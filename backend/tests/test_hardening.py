"""Production hardening: headers, CORS, rate limits, body limits, config, migrations."""

import os
import pathlib
import subprocess
import sys
import time

import pytest

from app import database, main
from tests.conftest import TEST_DB

BACKEND = pathlib.Path(__file__).resolve().parents[1]


def test_health(client):
    assert client.get("/health").json() == {"status": "ok"}


def test_security_headers(client):
    h = client.get("/health").headers
    assert h["x-content-type-options"] == "nosniff"
    assert h["x-frame-options"] == "DENY"
    assert h["cache-control"] == "no-store"
    assert "frame-ancestors 'none'" in h["content-security-policy"]
    assert "server" not in {k.lower() for k in h} or "uvicorn" not in h.get(
        "server", ""
    )


def test_cors_allows_frontend_only(client):
    ok = client.options(
        "/transactions",
        headers={
            "Origin": "http://localhost:5175",
            "Access-Control-Request-Method": "GET",
        },
    )
    assert ok.headers.get("access-control-allow-origin") == "http://localhost:5175"
    bad = client.options(
        "/transactions",
        headers={
            "Origin": "https://evil.example",
            "Access-Control-Request-Method": "GET",
        },
    )
    assert bad.headers.get("access-control-allow-origin") is None


def test_errors_do_not_leak_internals(client, alice):
    r = client.post(
        "/transactions",
        content=b"{not json",
        headers={**alice, "Content-Type": "application/json"},
    )
    assert r.status_code == 422
    assert "Traceback" not in r.text and "psycopg2" not in r.text


def test_body_size_limit(client, alice):
    r = client.post(
        "/categories",
        content=b"x" * (65 * 1024),
        headers={**alice, "Content-Type": "application/json"},
    )
    assert r.status_code == 413


def test_chunked_body_over_limit_rejected(client, alice):
    # A generator body is sent chunked, with no Content-Length header.
    chunks = (b"x" * 16 * 1024 for _ in range(8))
    r = client.post(
        "/categories",
        content=chunks,
        headers={**alice, "Content-Type": "application/json"},
    )
    assert r.status_code == 413
    assert r.json() == {"detail": "Request body too large."}


def test_chunked_body_under_limit_accepted(client, alice):
    chunks = (part for part in [b'{"name": ', b'"Groceries"}'])
    r = client.post(
        "/categories",
        content=chunks,
        headers={**alice, "Content-Type": "application/json"},
    )
    assert r.status_code == 201


def test_login_rate_limited_per_email(client, alice):
    codes = [
        client.post(
            "/login",
            json={"email": "alice@example.com", "password": "wrong-pass"},
            headers={"X-Forwarded-For": f"10.0.0.{i}"},
        ).status_code
        for i in range(12)
    ]
    assert codes[:10] == [401] * 10
    assert codes[-1] == 429
    # even the right password is blocked while locked out
    r = client.post(
        "/login",
        json={"email": "alice@example.com", "password": "correct-horse-1"},
        headers={"X-Forwarded-For": "10.9.9.9"},
    )
    assert r.status_code == 429


def test_login_rate_limited_per_ip(client, monkeypatch):
    monkeypatch.setattr(main.login_ip_limiter, "limit", 5)
    codes = [
        client.post(
            "/login",
            json={"email": f"u{i}@example.com", "password": "wrong-pass"},
            headers={"X-Forwarded-For": "203.0.113.7"},
        ).status_code
        for i in range(7)
    ]
    assert 429 in codes
    assert codes.index(429) == 5


def test_register_rate_limited(client, monkeypatch):
    monkeypatch.setattr(main.register_ip_limiter, "limit", 5)
    codes = [
        client.post(
            "/register",
            json={"email": f"n{i}@example.com", "password": "password123", "name": "N"},
            headers={"X-Forwarded-For": "198.51.100.1"},
        ).status_code
        for i in range(7)
    ]
    assert codes[:5] == [201] * 5 and codes[-1] == 429


def test_shared_proxy_ip_not_locked_out_by_normal_traffic(client):
    # Behind Vercel every user shares one IP; the old limits (20 logins, 60 refreshes) locked everyone out.
    proxy = {"X-Forwarded-For": "76.76.21.1"}
    logins = [
        client.post(
            "/login",
            json={"email": f"p{i}@example.com", "password": "wrong-pass"},
            headers=proxy,
        ).status_code
        for i in range(25)
    ]
    refreshes = [client.post("/refresh", headers=proxy).status_code for _ in range(70)]
    assert 429 not in logins
    assert 429 not in refreshes


def test_migrations_idempotent_and_no_personal_seed(client, alice, db):
    database.init_db()
    database.init_db()
    with db.cursor() as cur:
        cur.execute("SELECT count(*) FROM fixed_costs")
        assert cur.fetchone()[0] == 0, (
            "fixed costs must not be auto-seeded for any user"
        )
        cur.execute(
            "SELECT data_type FROM information_schema.columns WHERE table_name='transactions' AND column_name='amount'"
        )
        assert cur.fetchone()[0] == "numeric"


def test_legacy_upload_count_column_dropped(db):
    with db.cursor() as cur:
        cur.execute(
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS upload_count INTEGER DEFAULT 0"
        )
        database.init_db()
        cur.execute(
            "SELECT count(*) FROM information_schema.columns WHERE table_name='users' AND column_name='upload_count'"
        )
        assert cur.fetchone()[0] == 0


def test_legacy_real_columns_migrated(db):
    with db.cursor() as cur:
        cur.execute("ALTER TABLE transactions ALTER COLUMN amount TYPE REAL")
        cur.execute("ALTER TABLE budgets ALTER COLUMN monthly_limit TYPE REAL")
        cur.execute("ALTER TABLE fixed_costs ALTER COLUMN monthly_amount TYPE REAL")
    database.init_db()
    with db.cursor() as cur:
        cur.execute("""SELECT table_name, data_type FROM information_schema.columns
                       WHERE (table_name, column_name) IN (('transactions','amount'),('budgets','monthly_limit'),('fixed_costs','monthly_amount'))""")
        assert {t: dt for t, dt in cur.fetchall()} == {
            "transactions": "numeric",
            "budgets": "numeric",
            "fixed_costs": "numeric",
        }


def _import_config(**env):
    e = {
        k: v
        for k, v in os.environ.items()
        if k
        not in {
            "APP_ENV",
            "SECRET_KEY",
            "FRONTEND_URL",
            "COOKIE_SAMESITE",
            "TURNSTILE_SECRET_KEY",
        }
    }
    e.update(env)
    e["PYTHONDONTWRITEBYTECODE"] = "1"
    return subprocess.run(
        check=False,
        args=[
            sys.executable,
            "-c",
            "import app.config as c; print(c.IS_PROD, c.CORS_ORIGIN_REGEX, c.COOKIE_SECURE)",
        ],
        cwd=BACKEND,
        env=e,
        capture_output=True,
        text=True,
    )


def test_prod_rejects_weak_secret():
    r = _import_config(
        APP_ENV="production", SECRET_KEY="short", FRONTEND_URL="https://x.vercel.app"
    )
    assert r.returncode != 0 and "SECRET_KEY" in r.stderr


def test_prod_rejects_http_frontend():
    r = _import_config(
        APP_ENV="production", SECRET_KEY="k" * 48, FRONTEND_URL="http://x.vercel.app"
    )
    assert r.returncode != 0 and "FRONTEND_URL" in r.stderr


def test_prod_requires_turnstile_secret():
    r = _import_config(
        APP_ENV="production", SECRET_KEY="k" * 48, FRONTEND_URL="https://x.vercel.app"
    )
    assert r.returncode != 0 and "TURNSTILE_SECRET_KEY" in r.stderr


def test_prod_config_locks_down_cors_and_cookies():
    r = _import_config(
        APP_ENV="production",
        SECRET_KEY="k" * 48,
        FRONTEND_URL="https://x.vercel.app",
        TURNSTILE_SECRET_KEY="test-turnstile-secret",
    )
    assert r.returncode == 0, r.stderr
    assert r.stdout.split() == ["True", "None", "True"]


def test_prod_disables_api_docs():
    env = {k: v for k, v in os.environ.items()}
    env.update(
        APP_ENV="production",
        SECRET_KEY="k" * 48,
        FRONTEND_URL="https://x.vercel.app",
        DATABASE_URL=TEST_DB,
        TURNSTILE_SECRET_KEY="test-turnstile-secret",
    )
    code = "from app.main import app; print(app.docs_url, app.openapi_url)"
    r = subprocess.run(
        [sys.executable, "-c", code],
        check=True,
        cwd=BACKEND,
        env=env,
        capture_output=True,
        text=True,
    )
    assert r.returncode == 0, r.stderr
    assert r.stdout.split() == ["None", "None"]


def test_pool_recovers_from_killed_connections(client, alice, db):
    # Simulate a DB restart / network drop: terminate all app connections.
    with db.cursor() as cur:
        cur.execute(
            "SELECT pid FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid()"
        )
        pids = [row[0] for row in cur.fetchall()]
        cur.execute(
            "SELECT pg_terminate_backend(pid) FROM unnest(%s::int[]) AS pid", (pids,)
        )
        # pg_terminate_backend only signals; wait until the backends have actually
        # exited, otherwise a request can race the kill and the test is flaky.
        deadline = time.monotonic() + 5
        while time.monotonic() < deadline:
            cur.execute(
                "SELECT count(*) FROM pg_stat_activity WHERE pid = ANY(%s)", (pids,)
            )
            if cur.fetchone()[0] == 0:
                break
            time.sleep(0.05)
        else:
            pytest.fail("terminated backends did not exit within 5s")
    statuses = [client.get("/categories", headers=alice).status_code for _ in range(15)]
    assert statuses == [200] * 15


@pytest.mark.parametrize("n", [25])
def test_concurrent_requests_do_not_exhaust_pool(client, alice, n):
    from concurrent.futures import ThreadPoolExecutor

    with ThreadPoolExecutor(max_workers=n) as ex:
        codes = list(
            ex.map(
                lambda _: client.get("/transactions", headers=alice).status_code,
                range(n * 2),
            )
        )
    assert codes == [200] * (n * 2)

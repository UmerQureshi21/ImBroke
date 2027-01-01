"""Authentication: registration, login, JWT handling, refresh cookie lifecycle."""

from datetime import UTC, datetime, timedelta

import jwt
import pytest

from app import auth
from tests.conftest import register

SECRET = auth.SECRET_KEY


# ── Unit: passwords & tokens ────────────────────────────────────────────────


def test_password_hash_roundtrip():
    h = auth.hash_password("mysecret1")
    assert h != "mysecret1"
    assert auth.verify_password("mysecret1", h)
    assert not auth.verify_password("wrong", h)
    assert not auth.verify_password("", h)


def test_password_hashes_are_salted():
    assert auth.hash_password("same-pass") != auth.hash_password("same-pass")


def test_verify_rejects_overlong_password_instead_of_crashing():
    h = auth.hash_password("x" * 72)
    assert auth.verify_password("x" * 73, h) is False


def test_verify_handles_corrupt_hash():
    assert auth.verify_password("anything", "not-a-bcrypt-hash") is False


def test_access_token_claims():
    payload = jwt.decode(auth.create_access_token(42), SECRET, algorithms=["HS256"])
    assert payload["sub"] == "42"
    assert payload["typ"] == "access"
    exp = datetime.fromtimestamp(payload["exp"], tz=UTC)
    minutes = (exp - datetime.now(UTC)).total_seconds() / 60
    assert 0 < minutes <= auth.ACCESS_TOKEN_EXPIRE_MINUTES + 1


def test_refresh_tokens_unique_and_hashed():
    tokens = {auth.create_refresh_token() for _ in range(50)}
    assert len(tokens) == 50
    t = next(iter(tokens))
    assert len(t) == 64
    assert auth.hash_refresh_token(t) != t
    assert len(auth.hash_refresh_token(t)) == 64


# ── API: register / login ───────────────────────────────────────────────────


def test_register_returns_token_and_sets_httponly_cookie(client):
    r = client.post(
        "/register",
        json={"email": "a@example.com", "password": "password123", "name": "A"},
    )
    assert r.status_code == 201
    assert r.json()["name"] == "A"
    cookie = r.headers["set-cookie"].lower()
    assert "refresh_token=" in cookie
    assert "httponly" in cookie
    assert "samesite=strict" in cookie


def test_register_seeds_default_categories(client, alice):
    cats = client.get("/categories", headers=alice).json()
    assert "Other" in cats and len(cats) == 8


def test_register_duplicate_email_case_insensitive(client, alice):
    r = client.post(
        "/register",
        json={"email": "ALICE@Example.com", "password": "password123", "name": "X"},
    )
    assert r.status_code == 409


def test_login_success_and_case_insensitive_email(client, alice):
    r = client.post(
        "/login", json={"email": "  Alice@EXAMPLE.com ", "password": "correct-horse-1"}
    )
    assert r.status_code == 200
    assert r.json()["name"] == "Alice"


def test_login_wrong_password(client, alice):
    r = client.post(
        "/login", json={"email": "alice@example.com", "password": "nope-nope"}
    )
    assert r.status_code == 401
    assert r.json()["detail"] == "Invalid email or password."


def test_login_unknown_email_same_message(client):
    r = client.post(
        "/login", json={"email": "ghost@example.com", "password": "whatever1"}
    )
    assert r.status_code == 401
    assert r.json()["detail"] == "Invalid email or password."


def test_password_not_stored_in_plaintext(client, alice, db):
    with db.cursor() as cur:
        cur.execute("SELECT hashed_password FROM users")
        (h,) = cur.fetchone()
    assert "correct-horse-1" not in h and h.startswith("$2")


# ── JWT validation on protected routes ──────────────────────────────────────


@pytest.mark.parametrize(
    "path", ["/transactions", "/budgets", "/categories", "/fixed-costs", "/me"]
)
def test_protected_routes_require_auth(client, path):
    assert client.get(path).status_code == 401


def _forge(payload, key=SECRET, alg="HS256"):
    return {"Authorization": f"Bearer {jwt.encode(payload, key, algorithm=alg)}"}


def test_rejects_token_signed_with_other_key(client, alice):
    h = _forge(
        {
            "sub": "1",
            "typ": "access",
            "exp": datetime.now(UTC) + timedelta(minutes=5),
        },
        key="x" * 40,
    )
    assert client.get("/transactions", headers=h).status_code == 401


def test_rejects_alg_none_token(client, alice):
    h = _forge(
        {
            "sub": "1",
            "typ": "access",
            "exp": datetime.now(UTC) + timedelta(minutes=5),
        },
        key=None,
        alg="none",
    )
    assert client.get("/transactions", headers=h).status_code == 401


def test_rejects_expired_token(client, alice):
    h = _forge(
        {
            "sub": "1",
            "typ": "access",
            "exp": datetime.now(UTC) - timedelta(seconds=1),
        }
    )
    assert client.get("/transactions", headers=h).status_code == 401


def test_rejects_token_without_exp(client, alice):
    assert (
        client.get(
            "/transactions", headers=_forge({"sub": "1", "typ": "access"})
        ).status_code
        == 401
    )


@pytest.mark.parametrize("sub", ["abc", "0", "-1", "1 OR 1=1", ""])
def test_rejects_malformed_sub(client, alice, sub):
    h = _forge(
        {
            "sub": sub,
            "typ": "access",
            "exp": datetime.now(UTC) + timedelta(minutes=5),
        }
    )
    assert client.get("/transactions", headers=h).status_code == 401


def test_rejects_non_bearer_garbage(client):
    assert (
        client.get(
            "/transactions", headers={"Authorization": "Bearer not.a.jwt"}
        ).status_code
        == 401
    )
    assert (
        client.get(
            "/transactions", headers={"Authorization": "Basic Zm9vOmJhcg=="}
        ).status_code
        == 401
    )


# ── Refresh / logout ────────────────────────────────────────────────────────


def test_refresh_with_cookie_issues_new_access_token(client, alice):
    r = client.post("/refresh")
    assert r.status_code == 200
    new = {"Authorization": f"Bearer {r.json()['access_token']}"}
    assert client.get("/transactions", headers=new).status_code == 200
    assert r.json()["name"] == "Alice"


def test_refresh_without_cookie(client):
    assert client.post("/refresh").status_code == 401


def test_refresh_with_forged_cookie(client, alice):
    client.cookies.set("refresh_token", "0" * 64)
    assert client.post("/refresh").status_code == 401


def test_refresh_token_stored_hashed(client, alice, db):
    raw = client.cookies.get("refresh_token")
    with db.cursor() as cur:
        cur.execute("SELECT token FROM refresh_tokens")
        (stored,) = cur.fetchone()
    assert stored != raw
    assert stored == auth.hash_refresh_token(raw)


def test_expired_refresh_token_rejected(client, alice, db):
    with db.cursor() as cur:
        cur.execute(
            "UPDATE refresh_tokens SET expires_at = now() - interval '1 minute'"
        )
    assert client.post("/refresh").status_code == 401


def test_logout_revokes_refresh_token_without_access_token(client, alice):
    raw = client.cookies.get("refresh_token")
    r = client.post("/logout")  # no Authorization header needed
    assert r.status_code == 200
    client.cookies.set("refresh_token", raw)  # replay the old cookie
    assert client.post("/refresh").status_code == 401


def test_logout_is_idempotent(client):
    assert client.post("/logout").status_code == 200


def test_me(client, alice):
    assert client.get("/me", headers=alice).json() == {"name": "Alice"}


def test_token_for_deleted_user_rejected_on_me(client, db):
    h = register(client, email="gone@example.com")
    with db.cursor() as cur:
        cur.execute(
            "DELETE FROM refresh_tokens; DELETE FROM categories; DELETE FROM users"
        )
    assert client.get("/me", headers=h).status_code == 401

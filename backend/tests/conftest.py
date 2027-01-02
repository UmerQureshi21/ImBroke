"""Shared fixtures. Tests run against a real, disposable Postgres database.

Set TEST_DATABASE_URL to override. The database name MUST end in "_test";
the suite refuses to run otherwise so it can never wipe a real database.
"""

import os
import sys
from urllib.parse import urlparse

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

TEST_DB = os.environ.get(
    "TEST_DATABASE_URL", "postgresql://localhost:5432/budgeter_test"
)
_dbname = urlparse(TEST_DB).path.lstrip("/")
if not _dbname.endswith("_test"):
    raise RuntimeError(f"Refusing to run tests against non-test database {_dbname!r}")

# Set before importing the app; python-dotenv never overrides existing vars.
os.environ["DATABASE_URL"] = TEST_DB
os.environ["SECRET_KEY"] = "test-secret-key-for-testing-only-0123456789abcdef"
os.environ["APP_ENV"] = "test"
os.environ["FRONTEND_URL"] = "http://localhost:5175"

import psycopg2
import pytest
from fastapi.testclient import TestClient

from app import main

TABLES = "refresh_tokens, paybacks, fixed_costs, budgets, categories, transactions, accounts, users"


def _reset_schema() -> None:
    conn = psycopg2.connect(TEST_DB)
    conn.autocommit = True
    with conn.cursor() as cur:
        cur.execute("DROP SCHEMA public CASCADE; CREATE SCHEMA public;")
    conn.close()


@pytest.fixture(scope="session")
def client():
    _reset_schema()
    with TestClient(main.app) as c:  # runs lifespan -> init_db()
        yield c


@pytest.fixture(autouse=True)
def clean_state(client):
    conn = psycopg2.connect(TEST_DB)
    with conn, conn.cursor() as cur:
        cur.execute(f"TRUNCATE {TABLES} RESTART IDENTITY CASCADE")
    conn.close()
    for limiter in main.ALL_LIMITERS:
        limiter.reset()
    client.cookies.clear()
    yield


@pytest.fixture
def db():
    conn = psycopg2.connect(TEST_DB)
    conn.autocommit = True
    yield conn
    conn.close()


def register(
    client, email="alice@example.com", password="correct-horse-1", name="Alice"
):
    r = client.post(
        "/register", json={"email": email, "password": password, "name": name}
    )
    assert r.status_code == 201, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


@pytest.fixture
def alice(client):
    return register(client)


@pytest.fixture
def bob(client):
    h = register(client, email="bob@example.com", name="Bob")
    client.cookies.clear()
    return h


def add_txn(client, headers, **overrides):
    body = {
        "date": "2026-06-15",
        "merchant": "Tim Hortons",
        "amount": 4.75,
        "category": "Tim Hortons",
    }
    body.update(overrides)
    r = client.post("/transactions", json=body, headers=headers)
    assert r.status_code == 200, r.text
    return r.json()

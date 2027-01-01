"""Refresh-token rotation: each refresh swaps the cookie; a stale replay revokes every session."""

from __future__ import annotations

import psycopg2.extensions
from fastapi.testclient import TestClient


def _cookie(client: TestClient) -> str:
    token = client.cookies.get("refresh_token")
    assert token is not None
    return token


def test_refresh_rotates_the_cookie(client: TestClient, alice: dict[str, str]) -> None:
    before = _cookie(client)
    r = client.post("/refresh")
    assert r.status_code == 200
    assert _cookie(client) != before


def test_rotated_token_keeps_original_expiry(
    client: TestClient, alice: dict[str, str], db: psycopg2.extensions.connection
) -> None:
    client.post("/refresh")
    with db.cursor() as cur:
        cur.execute("SELECT count(DISTINCT expires_at) FROM refresh_tokens")
        assert cur.fetchone()[0] == 1


def test_old_token_within_grace_gets_access_without_rotating(
    client: TestClient, alice: dict[str, str]
) -> None:
    old = _cookie(client)
    client.post("/refresh")
    new = _cookie(client)
    client.cookies.set("refresh_token", old)
    r = client.post("/refresh")
    assert r.status_code == 200
    assert "access_token" in r.json()
    assert "set-cookie" not in r.headers
    client.cookies.set("refresh_token", new)
    assert client.post("/refresh").status_code == 200


def test_stale_replay_revokes_all_sessions(
    client: TestClient, alice: dict[str, str], db: psycopg2.extensions.connection
) -> None:
    old = _cookie(client)
    client.post("/refresh")
    new = _cookie(client)
    with db.cursor() as cur:
        cur.execute(
            "UPDATE refresh_tokens SET rotated_at = rotated_at - interval '1 minute' WHERE rotated_at IS NOT NULL"
        )
    client.cookies.set("refresh_token", old)
    r = client.post("/refresh")
    assert r.status_code == 401
    assert r.json()["detail"] == "Session revoked. Please sign in again."
    client.cookies.set("refresh_token", new)
    assert client.post("/refresh").status_code == 401
    with db.cursor() as cur:
        cur.execute("SELECT count(*) FROM refresh_tokens")
        assert cur.fetchone()[0] == 0


def test_revocation_only_affects_that_user(
    client: TestClient, alice: dict[str, str], db: psycopg2.extensions.connection
) -> None:
    alice_old = _cookie(client)
    client.post("/refresh")
    client.cookies.clear()
    client.post(
        "/register",
        json={
            "email": "carol@example.com",
            "password": "correct-horse-2",
            "name": "Carol",
        },
    )
    carol = _cookie(client)
    with db.cursor() as cur:
        cur.execute(
            "UPDATE refresh_tokens SET rotated_at = rotated_at - interval '1 minute' WHERE rotated_at IS NOT NULL"
        )
    client.cookies.set("refresh_token", alice_old)
    assert client.post("/refresh").status_code == 401
    client.cookies.set("refresh_token", carol)
    assert client.post("/refresh").status_code == 200

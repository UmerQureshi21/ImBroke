"""Turnstile bot check: required on sign-up, and on login once an email is rate limited."""

from __future__ import annotations

import io
import json
import urllib.error
import urllib.parse
import urllib.request

import pytest
from fastapi.testclient import TestClient

from app import config, main, turnstile

NEW_USER = {"email": "new@example.com", "password": "password123", "name": "New"}


@pytest.fixture
def turnstile_on(monkeypatch: pytest.MonkeyPatch) -> list[str]:
    """Enable Turnstile with a fake verifier that accepts only the token "good"; returns the tokens it saw."""
    seen: list[str] = []
    monkeypatch.setattr(config, "TURNSTILE_SECRET_KEY", "test-secret")

    def fake_verify(token: str) -> bool:
        seen.append(token)
        return token == "good"

    monkeypatch.setattr(turnstile, "_verify", fake_verify)
    return seen


def test_register_without_token_returns_428(
    client: TestClient, turnstile_on: list[str]
) -> None:
    r = client.post("/register", json=NEW_USER)
    assert r.status_code == 428
    assert r.json()["detail"] == "Please complete the bot check."


def test_register_with_failed_token_returns_403(
    client: TestClient, turnstile_on: list[str]
) -> None:
    r = client.post("/register", json={**NEW_USER, "turnstile_token": "bad"})
    assert r.status_code == 403


def test_register_with_valid_token_succeeds(
    client: TestClient, turnstile_on: list[str]
) -> None:
    r = client.post("/register", json={**NEW_USER, "turnstile_token": "good"})
    assert r.status_code == 201
    assert turnstile_on == ["good"]


def test_oversized_token_rejected(client: TestClient, turnstile_on: list[str]) -> None:
    r = client.post("/register", json={**NEW_USER, "turnstile_token": "x" * 2049})
    assert r.status_code == 422
    assert turnstile_on == []


def test_login_under_email_limit_needs_no_token(
    client: TestClient, alice: dict[str, str], turnstile_on: list[str]
) -> None:
    r = client.post(
        "/login", json={"email": "alice@example.com", "password": "correct-horse-1"}
    )
    assert r.status_code == 200
    assert turnstile_on == []


def test_login_over_email_limit_requires_token(
    client: TestClient,
    alice: dict[str, str],
    turnstile_on: list[str],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(main.login_email_limiter, "limit", 2)
    for _ in range(2):
        client.post(
            "/login", json={"email": "alice@example.com", "password": "wrong-pass"}
        )
    r = client.post(
        "/login", json={"email": "alice@example.com", "password": "correct-horse-1"}
    )
    assert r.status_code == 428


def test_real_user_not_locked_out_by_attacker_guesses(
    client: TestClient,
    alice: dict[str, str],
    turnstile_on: list[str],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(main.login_email_limiter, "limit", 2)
    for _ in range(5):
        client.post(
            "/login", json={"email": "alice@example.com", "password": "wrong-pass"}
        )
    r = client.post(
        "/login",
        json={
            "email": "alice@example.com",
            "password": "correct-horse-1",
            "turnstile_token": "good",
        },
    )
    assert r.status_code == 200


def test_verify_posts_secret_and_token(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(config, "TURNSTILE_SECRET_KEY", "test-secret")
    sent: dict[str, str] = {}

    def fake_urlopen(request: urllib.request.Request, timeout: float) -> io.BytesIO:
        assert request.full_url == turnstile.VERIFY_URL
        assert timeout == turnstile.VERIFY_TIMEOUT_SECONDS
        sent.update(urllib.parse.parse_qsl(request.data.decode()))
        return io.BytesIO(json.dumps({"success": True}).encode())

    monkeypatch.setattr(urllib.request, "urlopen", fake_urlopen)
    assert turnstile._verify("tok") is True
    assert sent == {"secret": "test-secret", "response": "tok"}


def test_verify_rejects_unsuccessful_response(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(config, "TURNSTILE_SECRET_KEY", "test-secret")
    monkeypatch.setattr(
        urllib.request,
        "urlopen",
        lambda request, timeout: io.BytesIO(json.dumps({"success": False}).encode()),
    )
    assert turnstile._verify("tok") is False


def test_cloudflare_unreachable_returns_503(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(config, "TURNSTILE_SECRET_KEY", "test-secret")

    def down(request: urllib.request.Request, timeout: float) -> io.BytesIO:
        raise urllib.error.URLError("unreachable")

    monkeypatch.setattr(urllib.request, "urlopen", down)
    r = client.post("/register", json={**NEW_USER, "turnstile_token": "tok"})
    assert r.status_code == 503

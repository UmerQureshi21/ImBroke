"""Per-user row caps stop one free account from growing the database without bound."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from app import main


def _txn(i: int) -> dict[str, object]:
    return {
        "date": "2026-05-01",
        "merchant": f"Shop {i}",
        "amount": 5.0,
        "category": "Other",
    }


def test_transaction_cap_returns_400(
    client: TestClient, alice: dict[str, str], monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(main, "MAX_TRANSACTIONS_PER_USER", 2)
    codes = [
        client.post("/transactions", json=_txn(i), headers=alice).status_code
        for i in range(3)
    ]
    assert codes == [200, 200, 400]
    assert (
        "limit"
        in client.post("/transactions", json=_txn(9), headers=alice).json()["detail"]
    )


def test_transaction_cap_is_per_user(
    client: TestClient,
    alice: dict[str, str],
    bob: dict[str, str],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(main, "MAX_TRANSACTIONS_PER_USER", 1)
    assert client.post("/transactions", json=_txn(1), headers=alice).status_code == 200
    assert client.post("/transactions", json=_txn(1), headers=bob).status_code == 200


def test_budget_cap_returns_400(
    client: TestClient, alice: dict[str, str], monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(main, "MAX_BUDGETS_PER_USER", 2)
    codes = [
        client.post(
            "/budgets",
            json={"category": f"Cat {i}", "monthly_limit": 10},
            headers=alice,
        ).status_code
        for i in range(3)
    ]
    assert codes == [200, 200, 400]


def test_existing_budget_can_be_updated_at_cap(
    client: TestClient, alice: dict[str, str], monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(main, "MAX_BUDGETS_PER_USER", 1)
    assert (
        client.post(
            "/budgets", json={"category": "Food", "monthly_limit": 10}, headers=alice
        ).status_code
        == 200
    )
    r = client.post(
        "/budgets", json={"category": "Food", "monthly_limit": 25}, headers=alice
    )
    assert r.status_code == 200
    assert client.get("/budgets", headers=alice).json() == {"Food": 25.0}

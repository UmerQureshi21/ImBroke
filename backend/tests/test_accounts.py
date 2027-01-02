"""Cards (credit/debit accounts) and their link to transactions."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from app import main
from tests.conftest import add_txn


def _card(
    client: TestClient,
    headers: dict[str, str],
    name: str = "AMEX Cobalt",
    kind: str = "credit",
) -> dict[str, object]:
    r = client.post("/accounts", json={"name": name, "kind": kind}, headers=headers)
    assert r.status_code == 201, r.text
    return r.json()


def test_create_and_list_cards(client: TestClient, alice: dict[str, str]) -> None:
    amex = _card(client, alice)
    td = _card(client, alice, "TD Debit", "debit")
    assert client.get("/accounts", headers=alice).json() == [amex, td]
    assert amex["kind"] == "credit" and td["kind"] == "debit"


def test_card_kind_must_be_credit_or_debit(
    client: TestClient, alice: dict[str, str]
) -> None:
    r = client.post("/accounts", json={"name": "Cash", "kind": "cash"}, headers=alice)
    assert r.status_code == 422


def test_duplicate_card_name_returns_409(
    client: TestClient, alice: dict[str, str]
) -> None:
    _card(client, alice)
    r = client.post(
        "/accounts", json={"name": "AMEX Cobalt", "kind": "credit"}, headers=alice
    )
    assert r.status_code == 409


def test_card_cap_returns_400(
    client: TestClient, alice: dict[str, str], monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(main, "MAX_ACCOUNTS_PER_USER", 1)
    _card(client, alice)
    r = client.post(
        "/accounts", json={"name": "TD Visa", "kind": "credit"}, headers=alice
    )
    assert r.status_code == 400


def test_rename_card(client: TestClient, alice: dict[str, str]) -> None:
    card = _card(client, alice)
    r = client.patch(f"/accounts/{card['id']}", json={"name": "Cobalt"}, headers=alice)
    assert r.status_code == 200
    assert r.json() == {"id": card["id"], "name": "Cobalt", "kind": "credit"}


def test_rename_card_to_existing_name_returns_409(
    client: TestClient, alice: dict[str, str]
) -> None:
    _card(client, alice)
    td = _card(client, alice, "TD Visa")
    r = client.patch(
        f"/accounts/{td['id']}", json={"name": "AMEX Cobalt"}, headers=alice
    )
    assert r.status_code == 409


def test_update_card_with_no_fields_returns_400(
    client: TestClient, alice: dict[str, str]
) -> None:
    card = _card(client, alice)
    assert (
        client.patch(f"/accounts/{card['id']}", json={}, headers=alice).status_code
        == 400
    )


def test_delete_card_keeps_its_transactions(
    client: TestClient, alice: dict[str, str]
) -> None:
    card = _card(client, alice)
    add_txn(client, alice, account_id=card["id"])
    assert client.delete(f"/accounts/{card['id']}", headers=alice).status_code == 200
    [txn] = client.get("/transactions", headers=alice).json()
    assert txn["account_id"] is None


def test_delete_missing_card_returns_404(
    client: TestClient, alice: dict[str, str]
) -> None:
    assert client.delete("/accounts/999", headers=alice).status_code == 404


def test_transaction_records_its_card(
    client: TestClient, alice: dict[str, str]
) -> None:
    card = _card(client, alice)
    created = add_txn(client, alice, account_id=card["id"])
    assert created["account_id"] == card["id"]
    assert (
        client.get("/transactions", headers=alice).json()[0]["account_id"] == card["id"]
    )


def test_transaction_without_card_has_null_card(
    client: TestClient, alice: dict[str, str]
) -> None:
    assert add_txn(client, alice)["account_id"] is None


def test_transaction_with_unknown_card_returns_400(
    client: TestClient, alice: dict[str, str]
) -> None:
    r = client.post(
        "/transactions",
        json={
            "date": "2026-06-15",
            "merchant": "X",
            "amount": 1,
            "category": "Other",
            "account_id": 999,
        },
        headers=alice,
    )
    assert r.status_code == 400


def test_move_transaction_to_another_card(
    client: TestClient, alice: dict[str, str]
) -> None:
    amex = _card(client, alice)
    td = _card(client, alice, "TD Debit", "debit")
    txn = add_txn(client, alice, account_id=amex["id"])
    r = client.patch(
        f"/transactions/{txn['id']}", json={"account_id": td["id"]}, headers=alice
    )
    assert r.status_code == 200
    assert r.json()["account_id"] == td["id"]


def test_cannot_list_or_change_another_users_card(
    client: TestClient, alice: dict[str, str], bob: dict[str, str]
) -> None:
    card = _card(client, alice)
    assert client.get("/accounts", headers=bob).json() == []
    assert (
        client.patch(
            f"/accounts/{card['id']}", json={"name": "Mine"}, headers=bob
        ).status_code
        == 404
    )
    assert client.delete(f"/accounts/{card['id']}", headers=bob).status_code == 404


def test_cannot_attach_another_users_card(
    client: TestClient, alice: dict[str, str], bob: dict[str, str]
) -> None:
    card = _card(client, alice)
    r = client.post(
        "/transactions",
        json={
            "date": "2026-06-15",
            "merchant": "X",
            "amount": 1,
            "category": "Other",
            "account_id": card["id"],
        },
        headers=bob,
    )
    assert r.status_code == 400
    bob_txn = add_txn(client, bob)
    r = client.patch(
        f"/transactions/{bob_txn['id']}", json={"account_id": card["id"]}, headers=bob
    )
    assert r.status_code == 400

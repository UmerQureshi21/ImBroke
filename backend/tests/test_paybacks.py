"""Paybacks: money friends send back for part of a purchase."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from app import main
from tests.conftest import add_txn


def _pay(
    client: TestClient, headers: dict[str, str], txn_id: int, *items: dict[str, object]
):
    return client.post(
        f"/transactions/{txn_id}/paybacks", json={"items": list(items)}, headers=headers
    )


def _item(
    amount: object = 25, date: str = "2026-06-16", **extra: object
) -> dict[str, object]:
    return {"amount": amount, "date": date, **extra}


def test_payback_reduces_net_amount(client: TestClient, alice: dict[str, str]) -> None:
    txn = add_txn(client, alice, amount=1174.07)
    r = _pay(client, alice, txn["id"], _item(600, from_name="Sam"))
    assert r.status_code == 201
    assert r.json()["net_amount"] == 574.07
    [listed] = client.get("/transactions", headers=alice).json()
    assert listed["amount"] == 1174.07
    assert listed["net_amount"] == 574.07
    assert [(p["amount"], p["from_name"]) for p in listed["paybacks"]] == [
        (600.0, "Sam")
    ]


def test_transaction_without_paybacks_nets_to_its_amount(
    client: TestClient, alice: dict[str, str]
) -> None:
    txn = add_txn(client, alice, amount=4.75)
    assert txn["net_amount"] == 4.75
    assert txn["paybacks"] == []


def test_split_adds_every_payback_at_once(
    client: TestClient, alice: dict[str, str]
) -> None:
    txn = add_txn(client, alice, amount=100)
    r = _pay(client, alice, txn["id"], _item(), _item(), _item())
    assert r.status_code == 201
    assert r.json()["net_amount"] == 25.0
    assert len(r.json()["paybacks"]) == 3


def test_paybacks_can_cover_the_whole_purchase(
    client: TestClient, alice: dict[str, str]
) -> None:
    txn = add_txn(client, alice, amount=50)
    assert _pay(client, alice, txn["id"], _item(50)).json()["net_amount"] == 0.0


def test_paybacks_over_the_purchase_return_400_and_add_nothing(
    client: TestClient, alice: dict[str, str]
) -> None:
    txn = add_txn(client, alice, amount=100)
    _pay(client, alice, txn["id"], _item(60))
    r = _pay(client, alice, txn["id"], _item(20), _item(30))
    assert r.status_code == 400
    [listed] = client.get("/transactions", headers=alice).json()
    assert len(listed["paybacks"]) == 1


def test_lowering_amount_below_paybacks_returns_400(
    client: TestClient, alice: dict[str, str]
) -> None:
    txn = add_txn(client, alice, amount=100)
    _pay(client, alice, txn["id"], _item(75))
    r = client.patch(f"/transactions/{txn['id']}", json={"amount": 50}, headers=alice)
    assert r.status_code == 400
    assert client.get("/transactions", headers=alice).json()[0]["amount"] == 100.0


def test_edit_keeps_paybacks_in_response(
    client: TestClient, alice: dict[str, str]
) -> None:
    txn = add_txn(client, alice, amount=100)
    _pay(client, alice, txn["id"], _item(25))
    r = client.patch(
        f"/transactions/{txn['id']}", json={"merchant": "Dinner"}, headers=alice
    )
    assert r.status_code == 200
    assert r.json()["net_amount"] == 75.0


@pytest.mark.parametrize(
    "item",
    [
        {"amount": 0, "date": "2026-06-16"},
        {"amount": 5, "date": "not-a-date"},
        {"amount": 5, "date": "2026-06-16", "from_name": "x" * 101},
        {"amount": 5, "date": "2026-06-16", "note": "extra"},
    ],
)
def test_invalid_payback_returns_422(
    client: TestClient, alice: dict[str, str], item: dict[str, object]
) -> None:
    txn = add_txn(client, alice)
    assert _pay(client, alice, txn["id"], item).status_code == 422


def test_empty_payback_list_returns_422(
    client: TestClient, alice: dict[str, str]
) -> None:
    txn = add_txn(client, alice)
    assert _pay(client, alice, txn["id"]).status_code == 422


def test_payback_cap_returns_400(
    client: TestClient, alice: dict[str, str], monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(main, "MAX_PAYBACKS_PER_USER", 2)
    txn = add_txn(client, alice, amount=100)
    assert _pay(client, alice, txn["id"], _item(1), _item(1)).status_code == 201
    assert _pay(client, alice, txn["id"], _item(1)).status_code == 400


def test_payback_on_missing_transaction_returns_404(
    client: TestClient, alice: dict[str, str]
) -> None:
    assert _pay(client, alice, 999, _item()).status_code == 404


def test_delete_payback_restores_net(client: TestClient, alice: dict[str, str]) -> None:
    txn = add_txn(client, alice, amount=100)
    payback_id = _pay(client, alice, txn["id"], _item(40)).json()["paybacks"][0]["id"]
    assert client.delete(f"/paybacks/{payback_id}", headers=alice).status_code == 200
    assert client.get("/transactions", headers=alice).json()[0]["net_amount"] == 100.0


def test_delete_missing_payback_returns_404(
    client: TestClient, alice: dict[str, str]
) -> None:
    assert client.delete("/paybacks/999", headers=alice).status_code == 404


def test_deleting_transaction_deletes_its_paybacks(
    client: TestClient, alice: dict[str, str], db
) -> None:
    txn = add_txn(client, alice, amount=100)
    _pay(client, alice, txn["id"], _item(40))
    client.delete(f"/transactions/{txn['id']}", headers=alice)
    with db.cursor() as cur:
        cur.execute("SELECT count(*) FROM paybacks")
        assert cur.fetchone()[0] == 0


def test_cannot_touch_another_users_paybacks(
    client: TestClient, alice: dict[str, str], bob: dict[str, str]
) -> None:
    txn = add_txn(client, alice, amount=100)
    payback_id = _pay(client, alice, txn["id"], _item(40)).json()["paybacks"][0]["id"]
    assert _pay(client, bob, txn["id"], _item(10)).status_code == 404
    assert client.delete(f"/paybacks/{payback_id}", headers=bob).status_code == 404
    assert client.get("/transactions", headers=bob).json() == []
    assert client.get("/transactions", headers=alice).json()[0]["net_amount"] == 60.0

"""Authorisation / IDOR: one user must never read or modify another's data."""

from tests.conftest import add_txn


def test_transactions_are_scoped_to_owner(client, alice, bob):
    add_txn(client, alice, merchant="Alice Only")
    assert client.get("/transactions", headers=bob).json() == []
    assert len(client.get("/transactions", headers=alice).json()) == 1


def test_cannot_patch_other_users_transaction(client, alice, bob):
    t = add_txn(client, alice)
    r = client.patch(f"/transactions/{t['id']}", json={"amount": 999}, headers=bob)
    assert r.status_code == 404
    assert client.get("/transactions", headers=alice).json()[0]["amount"] == 4.75


def test_cannot_delete_other_users_transaction(client, alice, bob):
    t = add_txn(client, alice)
    assert client.delete(f"/transactions/{t['id']}", headers=bob).status_code == 404
    assert len(client.get("/transactions", headers=alice).json()) == 1


def test_fixed_costs_are_scoped(client, alice, bob):
    r = client.post(
        "/fixed-costs",
        json={
            "display_name": "Rent",
            "merchant_pattern": "RENT",
            "monthly_amount": 1000,
        },
        headers=alice,
    )
    fc_id = r.json()["id"]
    assert client.get("/fixed-costs", headers=bob).json() == {"items": [], "total": 0}
    assert (
        client.patch(
            f"/fixed-costs/{fc_id}", json={"monthly_amount": 1}, headers=bob
        ).status_code
        == 404
    )
    client.delete(f"/fixed-costs/{fc_id}", headers=bob)
    assert client.get("/fixed-costs", headers=alice).json()["total"] == 1000


def test_budgets_and_categories_are_scoped(client, alice, bob):
    client.post(
        "/budgets", json={"category": "Shopping", "monthly_limit": 200}, headers=alice
    )
    client.post("/categories", json={"name": "Alice Cat"}, headers=alice)
    assert client.get("/budgets", headers=bob).json() == {}
    assert "Alice Cat" not in client.get("/categories", headers=bob).json()
    client.delete("/budgets/Shopping", headers=bob)
    client.delete("/categories/Alice%20Cat", headers=bob)
    assert client.get("/budgets", headers=alice).json() == {"Shopping": 200}
    assert "Alice Cat" in client.get("/categories", headers=alice).json()


def test_cannot_inject_user_id_in_body(client, alice, bob):
    body = {
        "date": "2026-06-15",
        "merchant": "X",
        "amount": 1,
        "category": "Other",
        "user_id": 2,
    }
    assert client.post("/transactions", json=body, headers=alice).status_code == 422
    t = add_txn(client, alice)
    assert (
        client.patch(
            f"/transactions/{t['id']}", json={"user_id": 2}, headers=alice
        ).status_code
        == 422
    )
    assert client.get("/transactions", headers=bob).json() == []

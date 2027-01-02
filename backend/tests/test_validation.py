"""Server-side input validation (the frontend is not a security boundary)."""

import pytest

from tests.conftest import add_txn

BASE = {"date": "2026-06-15", "merchant": "Coffee", "amount": 4.75, "category": "Other"}


def _post(client, h, **kw):
    return client.post("/transactions", json={**BASE, **kw}, headers=h)


@pytest.mark.parametrize(
    "amount",
    [
        0,
        -1,
        -0.01,
        0.001,
        10_000_001,
        "NaN",
        "Infinity",
        "-Infinity",
        "abc",
        None,
        [],
        {},
    ],
)
def test_bad_amounts_rejected(client, alice, amount):
    assert _post(client, alice, amount=amount).status_code == 422


def test_nan_literal_in_raw_json_rejected(client, alice):
    raw = b'{"date":"2026-06-15","merchant":"x","amount":NaN,"category":"Other"}'
    r = client.post(
        "/transactions",
        content=raw,
        headers={**alice, "Content-Type": "application/json"},
    )
    assert r.status_code == 422


def test_amount_rounded_to_cents_and_precise(client, alice):
    t = add_txn(client, alice, amount=12.999)
    assert t["amount"] == 13.0
    t = add_txn(client, alice, amount=12.99, merchant="Precise")
    assert t["amount"] == 12.99
    got = {
        x["merchant"]: x["amount"]
        for x in client.get("/transactions", headers=alice).json()
    }
    assert got["Precise"] == 12.99  # NUMERIC, not float4 (would be 12.98999977)


def test_amount_rounds_half_up_to_cents(client, alice):
    # A float would round 2.675 down to 2.67 (it is stored as 2.67499999...).
    assert add_txn(client, alice, amount=2.675)["amount"] == 2.68


def test_fixed_cost_total_is_exact(client, alice):
    for i, amount in enumerate([0.1, 0.2, 0.7]):
        r = client.post(
            "/fixed-costs",
            json={
                "display_name": f"FC {i}",
                "merchant_pattern": f"P{i}",
                "monthly_amount": amount,
            },
            headers=alice,
        )
        assert r.status_code == 201
    assert client.get("/fixed-costs", headers=alice).json()["total"] == 1.0


def test_large_amount_keeps_cents(client, alice):
    t = add_txn(client, alice, amount=123456.78)
    assert client.get("/transactions", headers=alice).json()[0]["amount"] == 123456.78
    assert t["amount"] == 123456.78


@pytest.mark.parametrize(
    "d",
    [
        "2026-02-30",
        "2026-13-01",
        "06/15/2026",
        "2026-6-1",
        "yesterday",
        "",
        "1800-01-01",
        "2026-06-15T00:00:00",
        "20260615",
        "2026-06-15; DROP TABLE users",
        1718409600,
    ],
)
def test_bad_dates_rejected(client, alice, d):
    assert _post(client, alice, date=d).status_code == 422


@pytest.mark.parametrize(
    "field,value",
    [
        ("merchant", ""),
        ("merchant", "   "),
        ("merchant", "x" * 201),
        ("merchant", "nul\x00byte"),
        ("merchant", "line\nbreak"),
        ("category", "c" * 51),
        ("category", ""),
        ("category", "tab\there"),
    ],
)
def test_bad_text_rejected(client, alice, field, value):
    assert _post(client, alice, **{field: value}).status_code == 422


def test_missing_fields_rejected(client, alice):
    assert (
        client.post("/transactions", json={"merchant": "x"}, headers=alice).status_code
        == 422
    )


def test_whitespace_trimmed(client, alice):
    t = add_txn(client, alice, merchant="  Tim  ", category=" Other ")
    assert t["merchant"] == "Tim" and t["category"] == "Other"


def test_duplicate_transaction_409(client, alice):
    assert _post(client, alice).status_code == 200
    assert _post(client, alice).status_code == 409


def test_validation_errors_do_not_reflect_input(client, alice):
    r = _post(client, alice, merchant="<script>alert(1)</script>" * 20)
    assert r.status_code == 422
    assert "<script>" not in r.text
    assert r.json()["errors"][0]["loc"] == ["body", "merchant"]


def test_patch_into_duplicate_is_409_not_500(client, alice):
    add_txn(client, alice, merchant="A")
    b = add_txn(client, alice, merchant="B")
    r = client.patch(f"/transactions/{b['id']}", json={"merchant": "A"}, headers=alice)
    assert r.status_code == 409


def test_patch_validates_fields(client, alice):
    t = add_txn(client, alice)
    assert (
        client.patch(
            f"/transactions/{t['id']}", json={"amount": -5}, headers=alice
        ).status_code
        == 422
    )
    assert (
        client.patch(
            f"/transactions/{t['id']}", json={"date": "nope"}, headers=alice
        ).status_code
        == 422
    )
    assert (
        client.patch(f"/transactions/{t['id']}", json={}, headers=alice).status_code
        == 400
    )


def test_patch_returns_updated_row(client, alice):
    t = add_txn(client, alice)
    r = client.patch(
        f"/transactions/{t['id']}",
        json={"category": "Shopping", "amount": 5},
        headers=alice,
    )
    assert r.json() == {**t, "category": "Shopping", "amount": 5.0, "net_amount": 5.0}


# ── Auth input ──────────────────────────────────────────────────────────────


@pytest.mark.parametrize(
    "email", ["", "no-at-sign", "a@b", "a b@c.com", "a@b.c\x00", "x" * 250 + "@a.com"]
)
def test_register_bad_email(client, email):
    r = client.post(
        "/register", json={"email": email, "password": "password123", "name": "X"}
    )
    assert r.status_code == 422


@pytest.mark.parametrize("pw", ["short", "1234567", "x" * 73, "é" * 37, "pass\x00word"])
def test_register_bad_password(client, pw):
    r = client.post(
        "/register", json={"email": "a@example.com", "password": pw, "name": "X"}
    )
    assert r.status_code == 422


def test_register_name_required(client):
    r = client.post(
        "/register",
        json={"email": "a@example.com", "password": "password123", "name": "   "},
    )
    assert r.status_code == 422


def test_login_overlong_password_is_401_not_500(client, alice):
    r = client.post(
        "/login", json={"email": "alice@example.com", "password": "x" * 500}
    )
    assert r.status_code == 401


# ── Budgets / categories / fixed costs ──────────────────────────────────────


@pytest.mark.parametrize("limit", [0, -10, "NaN", 1e12])
def test_bad_budget_limits(client, alice, limit):
    assert (
        client.post(
            "/budgets",
            json={"category": "Other", "monthly_limit": limit},
            headers=alice,
        ).status_code
        == 422
    )


def test_category_with_slash_can_be_deleted(client, alice):
    client.post("/categories", json={"name": "Food/Drink"}, headers=alice)
    assert client.delete("/categories/Food%2FDrink", headers=alice).status_code == 200
    assert "Food/Drink" not in client.get("/categories", headers=alice).json()


def test_category_count_capped(client, alice):
    for i in range(92):
        client.post("/categories", json={"name": f"c{i}"}, headers=alice)
    r = client.post("/categories", json={"name": "one-too-many"}, headers=alice)
    assert r.status_code == 400


@pytest.mark.parametrize(
    "body",
    [
        {"display_name": "", "merchant_pattern": "X", "monthly_amount": 5},
        {"display_name": "X", "merchant_pattern": "", "monthly_amount": 5},
        {"display_name": "X", "merchant_pattern": "X", "monthly_amount": -5},
        {"display_name": "X", "merchant_pattern": "X", "monthly_amount": "Infinity"},
    ],
)
def test_bad_fixed_costs(client, alice, body):
    assert client.post("/fixed-costs", json=body, headers=alice).status_code == 422


def test_fixed_cost_crud(client, alice):
    r = client.post(
        "/fixed-costs",
        json={
            "display_name": "Gym",
            "merchant_pattern": "GYM",
            "monthly_amount": 49.99,
        },
        headers=alice,
    )
    fc = r.json()
    assert r.status_code == 201 and fc["monthly_amount"] == 49.99
    assert (
        client.patch(
            f"/fixed-costs/{fc['id']}", json={"monthly_amount": 55}, headers=alice
        ).status_code
        == 200
    )
    assert client.get("/fixed-costs", headers=alice).json()["total"] == 55
    assert client.delete(f"/fixed-costs/{fc['id']}", headers=alice).status_code == 204
    assert client.get("/fixed-costs", headers=alice).json()["items"] == []

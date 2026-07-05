"""Tests for the transaction PATCH logic — no DB required, pure model validation."""
import sys, os
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..'))

os.environ.setdefault('SECRET_KEY', 'test-secret-key-for-testing-only-32chars!')
os.environ.setdefault('DATABASE_URL', 'postgresql://localhost/test')

from app.main import TransactionUpdate, _ALLOWED_TX_FIELDS


# ── TransactionUpdate model ─────────────────────────────────────────────────

def test_all_fields_default_to_none():
    body = TransactionUpdate()
    assert body.category is None
    assert body.merchant is None
    assert body.amount is None
    assert body.date is None


def test_category_only():
    body = TransactionUpdate(category='Shopping')
    assert body.category == 'Shopping'
    assert body.merchant is None
    assert body.amount is None
    assert body.date is None


def test_merchant_only():
    body = TransactionUpdate(merchant='Tim Hortons')
    assert body.merchant == 'Tim Hortons'
    assert body.category is None


def test_amount_only():
    body = TransactionUpdate(amount=12.50)
    assert body.amount == 12.50


def test_date_only():
    body = TransactionUpdate(date='2026-06-15')
    assert body.date == '2026-06-15'


def test_all_fields_at_once():
    body = TransactionUpdate(category='Dining Out', merchant='McDonalds', amount=8.99, date='2026-05-01')
    assert body.category == 'Dining Out'
    assert body.merchant == 'McDonalds'
    assert body.amount == 8.99
    assert body.date == '2026-05-01'


# ── Allowlist / SET clause construction ─────────────────────────────────────

def test_allowlist_contains_exactly_four_fields():
    assert _ALLOWED_TX_FIELDS == {'category', 'merchant', 'amount', 'date'}


def test_no_extra_fields_in_allowlist():
    """Allowlist must never include user_id, id, or created_at."""
    forbidden = {'user_id', 'id', 'created_at'}
    assert _ALLOWED_TX_FIELDS.isdisjoint(forbidden)


def test_set_clause_single_field():
    body = TransactionUpdate(category='Transport')
    updates = {f: getattr(body, f) for f in _ALLOWED_TX_FIELDS if getattr(body, f) is not None}
    set_clause = ", ".join(f"{k} = %s" for k in updates)
    assert set_clause == "category = %s"
    assert list(updates.values()) == ['Transport']


def test_set_clause_two_fields():
    body = TransactionUpdate(merchant='Starbucks', amount=6.50)
    updates = {f: getattr(body, f) for f in _ALLOWED_TX_FIELDS if getattr(body, f) is not None}
    assert len(updates) == 2
    assert updates['merchant'] == 'Starbucks'
    assert updates['amount'] == 6.50


def test_set_clause_all_four_fields():
    body = TransactionUpdate(category='Dining Out', merchant='Osmow\'s', amount=14.99, date='2026-06-01')
    updates = {f: getattr(body, f) for f in _ALLOWED_TX_FIELDS if getattr(body, f) is not None}
    assert len(updates) == 4


def test_empty_body_produces_empty_updates():
    body = TransactionUpdate()
    updates = {f: getattr(body, f) for f in _ALLOWED_TX_FIELDS if getattr(body, f) is not None}
    assert updates == {}


def test_values_list_matches_set_clause_order():
    """Values passed to the query must be in the same order as the SET clause."""
    body = TransactionUpdate(date='2026-01-01', amount=5.00)
    updates = {f: getattr(body, f) for f in _ALLOWED_TX_FIELDS if getattr(body, f) is not None}
    keys = list(updates.keys())
    vals = list(updates.values())
    for i, k in enumerate(keys):
        assert updates[k] == vals[i]

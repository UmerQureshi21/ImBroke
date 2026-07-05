"""Tests for TD CSV parsing logic."""
import sys, os
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..'))

# Stub out env vars so auth.py doesn't raise on import
os.environ.setdefault('SECRET_KEY', 'test-secret-key-for-testing-only')
os.environ.setdefault('DATABASE_URL', 'postgresql://localhost/test')

from app.main import parse_td_csv


def csv_rows(*rows):
    return '\n'.join(','.join(r) for r in rows)


# ── Normal cases ────────────────────────────────────────────────────────────

def test_parses_single_debit():
    content = csv_rows(['06/15/2026', 'Tim Hortons', '4.75', '', '100.00'])
    result = parse_td_csv(content)
    assert len(result) == 1
    assert result[0] == {'date': '2026-06-15', 'merchant': 'Tim Hortons', 'amount': 4.75}

def test_parses_multiple_debits():
    content = csv_rows(
        ['05/01/2026', 'McDonalds', '12.50', '', '200.00'],
        ['05/03/2026', 'Shoppers', '8.99', '', '191.01'],
    )
    result = parse_td_csv(content)
    assert len(result) == 2
    assert result[0]['date'] == '2026-05-01'
    assert result[1]['merchant'] == 'Shoppers'

def test_skips_credits():
    """Rows with empty debit field (credits/deposits) should be ignored."""
    content = csv_rows(
        ['06/01/2026', 'Payroll Deposit', '', '2000.00', '2000.00'],
        ['06/02/2026', 'Coffee', '5.00', '', '1995.00'],
    )
    result = parse_td_csv(content)
    assert len(result) == 1
    assert result[0]['merchant'] == 'Coffee'

def test_skips_zero_amount():
    content = csv_rows(['06/01/2026', 'Mystery', '0', '', '500.00'])
    result = parse_td_csv(content)
    assert result == []

def test_skips_negative_amount():
    content = csv_rows(['06/01/2026', 'Refund', '-10.00', '', '510.00'])
    result = parse_td_csv(content)
    assert result == []

def test_skips_invalid_date():
    content = csv_rows(['not-a-date', 'Coffee', '3.50', '', '100.00'])
    result = parse_td_csv(content)
    assert result == []

def test_skips_non_numeric_amount():
    content = csv_rows(['06/01/2026', 'Coffee', 'abc', '', '100.00'])
    result = parse_td_csv(content)
    assert result == []

def test_skips_short_rows():
    """Rows with fewer than 4 columns should be silently skipped."""
    content = csv_rows(['06/01/2026', 'Coffee'])
    result = parse_td_csv(content)
    assert result == []

def test_empty_file():
    result = parse_td_csv('')
    assert result == []

def test_whitespace_trimmed():
    content = csv_rows(['  06/15/2026  ', '  Tim Hortons  ', '4.75', '', '100.00'])
    result = parse_td_csv(content)
    assert result[0]['merchant'] == 'Tim Hortons'
    assert result[0]['date'] == '2026-06-15'

def test_date_format_iso():
    """Date must be converted from MM/DD/YYYY to YYYY-MM-DD."""
    content = csv_rows(['12/31/2025', 'NYE Dinner', '99.99', '', '0.01'])
    result = parse_td_csv(content)
    assert result[0]['date'] == '2025-12-31'

def test_mixed_valid_invalid():
    content = csv_rows(
        ['06/01/2026', 'Coffee', '3.50', '', '100.00'],
        ['bad-date', 'Stuff', '5.00', '', '95.00'],
        ['06/03/2026', 'Lunch', '12.00', '', '83.00'],
    )
    result = parse_td_csv(content)
    assert len(result) == 2
    assert result[0]['merchant'] == 'Coffee'
    assert result[1]['merchant'] == 'Lunch'

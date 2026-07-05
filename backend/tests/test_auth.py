"""Tests for auth utilities."""
import sys, os
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..'))

os.environ.setdefault('SECRET_KEY', 'test-secret-key-for-testing-only-32chars!')
os.environ.setdefault('DATABASE_URL', 'postgresql://localhost/test')

from jose import jwt
from app.auth import (
    hash_password, verify_password,
    create_access_token, create_refresh_token,
    ACCESS_TOKEN_EXPIRE_MINUTES, ALGORITHM,
)


# ── Password hashing ────────────────────────────────────────────────────────

def test_hash_is_not_plaintext():
    h = hash_password('secret123')
    assert h != 'secret123'

def test_verify_correct_password():
    h = hash_password('mysecret')
    assert verify_password('mysecret', h) is True

def test_verify_wrong_password():
    h = hash_password('mysecret')
    assert verify_password('wrongpassword', h) is False

def test_verify_empty_password_against_hash():
    h = hash_password('notempty')
    assert verify_password('', h) is False

def test_different_hashes_same_password():
    """bcrypt generates unique salts — two hashes of the same password differ."""
    h1 = hash_password('same')
    h2 = hash_password('same')
    assert h1 != h2
    assert verify_password('same', h1)
    assert verify_password('same', h2)


# ── Access token ────────────────────────────────────────────────────────────

def test_access_token_contains_user_id():
    token = create_access_token(42)
    secret = os.environ['SECRET_KEY']
    payload = jwt.decode(token, secret, algorithms=[ALGORITHM])
    assert payload['sub'] == '42'

def test_access_token_has_expiry():
    from datetime import datetime, timezone
    token = create_access_token(1)
    secret = os.environ['SECRET_KEY']
    payload = jwt.decode(token, secret, algorithms=[ALGORITHM])
    exp = datetime.fromtimestamp(payload['exp'], tz=timezone.utc)
    now = datetime.now(timezone.utc)
    diff_minutes = (exp - now).total_seconds() / 60
    assert 0 < diff_minutes <= ACCESS_TOKEN_EXPIRE_MINUTES + 1

def test_different_user_ids_produce_different_tokens():
    t1 = create_access_token(1)
    t2 = create_access_token(2)
    assert t1 != t2


# ── Refresh token ───────────────────────────────────────────────────────────

def test_refresh_token_is_hex_string():
    token = create_refresh_token()
    assert isinstance(token, str)
    int(token, 16)  # raises ValueError if not valid hex

def test_refresh_tokens_are_unique():
    tokens = {create_refresh_token() for _ in range(50)}
    assert len(tokens) == 50  # all unique

def test_refresh_token_length():
    token = create_refresh_token()
    assert len(token) == 64  # secrets.token_hex(32) → 64 hex chars

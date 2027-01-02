import contextlib
import os
import select
import threading

import psycopg2
import psycopg2.extras
import psycopg2.pool

_pool: psycopg2.pool.ThreadedConnectionPool | None = None
_pool_lock = threading.Lock()

# Schema for fresh installs — tables already existing are unaffected (IF NOT EXISTS).
_SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
    id SERIAL PRIMARY KEY,
    email TEXT UNIQUE NOT NULL,
    hashed_password TEXT NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS transactions (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id),
    date TEXT NOT NULL,
    merchant TEXT NOT NULL,
    amount NUMERIC(12,2) NOT NULL,
    category TEXT NOT NULL,
    created_at TIMESTAMP DEFAULT date_trunc('hour', CURRENT_TIMESTAMP),
    UNIQUE (user_id, date, merchant, amount)
);

CREATE TABLE IF NOT EXISTS budgets (
    user_id INTEGER NOT NULL REFERENCES users(id),
    category TEXT NOT NULL,
    monthly_limit NUMERIC(12,2) NOT NULL,
    PRIMARY KEY (user_id, category)
);

CREATE TABLE IF NOT EXISTS categories (
    user_id INTEGER NOT NULL REFERENCES users(id),
    name TEXT NOT NULL,
    PRIMARY KEY (user_id, name)
);

CREATE TABLE IF NOT EXISTS refresh_tokens (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id),
    token TEXT UNIQUE NOT NULL,
    expires_at TIMESTAMP NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS fixed_costs (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    display_name TEXT NOT NULL,
    merchant_pattern TEXT NOT NULL,
    monthly_amount NUMERIC(12,2) NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
"""

# Each migration is idempotent — safe to re-run on every startup.
_MIGRATIONS = [
    # 0: deduplicate then add unique constraint on legacy schema (no user_id)
    """
    DO $$ BEGIN
        IF NOT EXISTS (
            SELECT 1 FROM pg_constraint
            WHERE conname = 'transactions_date_merchant_amount_key'
        ) THEN
            DELETE FROM transactions
            WHERE id NOT IN (
                SELECT MIN(id) FROM transactions GROUP BY date, merchant, amount
            );
            ALTER TABLE transactions ADD CONSTRAINT transactions_date_merchant_amount_key UNIQUE (date, merchant, amount);
        END IF;
    END $$;
    """,
    # 1: created_at hour precision
    "ALTER TABLE transactions ALTER COLUMN created_at SET DEFAULT date_trunc('hour', CURRENT_TIMESTAMP);",
    # 2: add user_id to transactions, assign existing rows to first user
    """
    DO $$ BEGIN
        IF NOT EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_name = 'transactions' AND column_name = 'user_id'
        ) THEN
            ALTER TABLE transactions ADD COLUMN user_id INTEGER REFERENCES users(id);
            UPDATE transactions SET user_id = (SELECT id FROM users ORDER BY id LIMIT 1) WHERE user_id IS NULL;
            ALTER TABLE transactions ALTER COLUMN user_id SET NOT NULL;
        END IF;
    END $$;
    """,
    # 3: add user_id to budgets, assign existing rows to first user, fix primary key
    """
    DO $$ BEGIN
        IF NOT EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_name = 'budgets' AND column_name = 'user_id'
        ) THEN
            ALTER TABLE budgets ADD COLUMN user_id INTEGER REFERENCES users(id);
            UPDATE budgets SET user_id = (SELECT id FROM users ORDER BY id LIMIT 1) WHERE user_id IS NULL;
            ALTER TABLE budgets ALTER COLUMN user_id SET NOT NULL;
            ALTER TABLE budgets DROP CONSTRAINT budgets_pkey;
            ALTER TABLE budgets ADD PRIMARY KEY (user_id, category);
        END IF;
    END $$;
    """,
    # 4: replace old unique constraint with per-user one
    """
    DO $$ BEGIN
        IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'transactions_date_merchant_amount_key') THEN
            ALTER TABLE transactions DROP CONSTRAINT transactions_date_merchant_amount_key;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'transactions_user_date_merchant_amount_key') THEN
            ALTER TABLE transactions ADD CONSTRAINT transactions_user_date_merchant_amount_key UNIQUE (user_id, date, merchant, amount);
        END IF;
    END $$;
    """,
    # 5: (removed) added users.upload_count for the deleted CSV import; dropped by 14.
    # 6: add name column to users
    """
    DO $$ BEGIN
        IF NOT EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_name = 'users' AND column_name = 'name'
        ) THEN
            ALTER TABLE users ADD COLUMN name TEXT NOT NULL DEFAULT '';
        END IF;
    END $$;
    """,
    # 7: seed default categories for existing users who have none yet
    """
    DO $$ DECLARE
        uid INTEGER;
        cats TEXT[] := ARRAY['Dining Out','Entertainment','Health & Wellness','Other','Personal Care','Shopping','Tim Hortons','Transport'];
        cat TEXT;
    BEGIN
        FOR uid IN SELECT id FROM users LOOP
            IF NOT EXISTS (SELECT 1 FROM categories WHERE user_id = uid) THEN
                FOREACH cat IN ARRAY cats LOOP
                    INSERT INTO categories (user_id, name) VALUES (uid, cat) ON CONFLICT DO NOTHING;
                END LOOP;
            END IF;
        END LOOP;
    END $$;
    """,
    # 8: add indexes for frequently queried columns
    """
    DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname = 'idx_transactions_user_id') THEN
            CREATE INDEX idx_transactions_user_id ON transactions(user_id);
        END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname = 'idx_transactions_user_date') THEN
            CREATE INDEX idx_transactions_user_date ON transactions(user_id, date);
        END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname = 'idx_refresh_tokens_user_id') THEN
            CREATE INDEX idx_refresh_tokens_user_id ON refresh_tokens(user_id);
        END IF;
    END $$;
    """,
    # 9: create fixed_costs table (idempotent via IF NOT EXISTS in schema, this is a no-op guard)
    """
    DO $$ BEGIN
        IF NOT EXISTS (
            SELECT 1 FROM information_schema.tables WHERE table_name = 'fixed_costs'
        ) THEN
            CREATE TABLE fixed_costs (
                id SERIAL PRIMARY KEY,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                display_name TEXT NOT NULL,
                merchant_pattern TEXT NOT NULL,
                monthly_amount REAL NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );
        END IF;
    END $$;
    """,
    # 10: (removed) previously seeded the owner's personal fixed costs into
    #     user_id=1 on every startup. On a fresh prod DB that leaks personal
    #     data to whoever registers first, and it resurrected deleted rows.
    # 11: money columns REAL (float4, ~7 significant digits) -> NUMERIC(12,2)
    """
    DO $$ BEGIN
        IF EXISTS (SELECT 1 FROM information_schema.columns
                   WHERE table_name = 'transactions' AND column_name = 'amount' AND data_type = 'real') THEN
            ALTER TABLE transactions ALTER COLUMN amount TYPE NUMERIC(12,2) USING round(amount::numeric, 2);
        END IF;
        IF EXISTS (SELECT 1 FROM information_schema.columns
                   WHERE table_name = 'budgets' AND column_name = 'monthly_limit' AND data_type = 'real') THEN
            ALTER TABLE budgets ALTER COLUMN monthly_limit TYPE NUMERIC(12,2) USING round(monthly_limit::numeric, 2);
        END IF;
        IF EXISTS (SELECT 1 FROM information_schema.columns
                   WHERE table_name = 'fixed_costs' AND column_name = 'monthly_amount' AND data_type = 'real') THEN
            ALTER TABLE fixed_costs ALTER COLUMN monthly_amount TYPE NUMERIC(12,2) USING round(monthly_amount::numeric, 2);
        END IF;
    END $$;
    """,
    # 12: index for fixed_costs lookups by user
    "CREATE INDEX IF NOT EXISTS idx_fixed_costs_user_id ON fixed_costs(user_id);",
    # 13: case-insensitive email lookups (login/register normalise to lower)
    "CREATE INDEX IF NOT EXISTS idx_users_email_lower ON users (lower(email));",
    # 14: upload_count belonged to the removed CSV import and is never read
    "ALTER TABLE users DROP COLUMN IF EXISTS upload_count;",
    # 15: refresh-token rotation marks the replaced token instead of deleting it
    "ALTER TABLE refresh_tokens ADD COLUMN IF NOT EXISTS rotated_at TIMESTAMP;",
    # 16: cards (credit/debit accounts); a transaction optionally belongs to one
    """
    CREATE TABLE IF NOT EXISTS accounts (
        id SERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        kind TEXT NOT NULL CHECK (kind IN ('credit', 'debit')),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE (user_id, name)
    );
    ALTER TABLE transactions ADD COLUMN IF NOT EXISTS account_id INTEGER
        REFERENCES accounts(id) ON DELETE SET NULL;
    """,
    # 17: paybacks (friends repaying part of a purchase); net = amount - paybacks
    """
    CREATE TABLE IF NOT EXISTS paybacks (
        id SERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        transaction_id INTEGER NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
        amount NUMERIC(12,2) NOT NULL CHECK (amount > 0),
        date TEXT NOT NULL,
        from_name TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_paybacks_transaction_id ON paybacks(transaction_id);
    """,
]


POOL_MIN = int(os.getenv("DB_POOL_MIN", "1"))
POOL_MAX = int(os.getenv("DB_POOL_MAX", "10"))
_pool_slots = threading.BoundedSemaphore(POOL_MAX)
_MIGRATION_LOCK_ID = 7_220_431  # arbitrary, constant advisory-lock key


def _dsn() -> str:
    url = os.getenv("DATABASE_URL")
    if not url:
        raise RuntimeError("DATABASE_URL environment variable not set")
    return url


def _connect_kwargs() -> dict:
    return {
        "connect_timeout": 10,
        # Cap runaway queries and stuck transactions server-side.
        "options": "-c statement_timeout=15000 -c idle_in_transaction_session_timeout=30000",
        "keepalives": 1,
        "keepalives_idle": 30,
        "keepalives_interval": 10,
        "keepalives_count": 3,
    }


def _get_pool() -> psycopg2.pool.ThreadedConnectionPool:
    global _pool
    if _pool is None:
        with _pool_lock:
            if _pool is None:
                _pool = psycopg2.pool.ThreadedConnectionPool(
                    POOL_MIN, POOL_MAX, _dsn(), **_connect_kwargs()
                )
    return _pool


def init_db() -> None:
    """Create schema and run migrations. Serialised with an advisory lock so
    multiple workers starting at once don't race on DDL."""
    conn = psycopg2.connect(_dsn(), **_connect_kwargs())
    try:
        with conn.cursor() as cur:
            cur.execute("SET statement_timeout = 0")
            cur.execute("SELECT pg_advisory_xact_lock(%s)", (_MIGRATION_LOCK_ID,))
            cur.execute(_SCHEMA)
            for migration in _MIGRATIONS:
                cur.execute(migration)
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()
    _get_pool()


def close_pool() -> None:
    global _pool
    with _pool_lock:
        if _pool is not None:
            _pool.closeall()
            _pool = None


def _has_pending_data(conn) -> bool:
    """An idle connection (no query in flight, no LISTEN) should have nothing
    to read. If the socket is readable, the server has sent a termination
    notice or closed it (DB restart, idle timeout, admin kill)."""
    fd = conn.fileno()
    if hasattr(select, "poll"):
        p = select.poll()
        p.register(fd, select.POLLIN | select.POLLERR | select.POLLHUP)
        return bool(p.poll(0))
    return bool(select.select([fd], [], [], 0)[0])


def _checkout_healthy(pool: psycopg2.pool.ThreadedConnectionPool):
    """Get a pooled connection, discarding any the server has already closed,
    so a DB restart doesn't turn into a burst of 500s. The check is a
    zero-timeout poll() syscall, not a query round-trip."""
    for _ in range(POOL_MAX + 1):
        conn = pool.getconn()
        try:
            if not conn.closed and not _has_pending_data(conn):
                return conn
        except (psycopg2.Error, OSError, ValueError):
            pass
        pool.putconn(conn, close=True)
    return pool.getconn()


@contextlib.contextmanager
def get_conn():
    pool = _get_pool()
    # Block (briefly) for a free slot instead of raising PoolError under load.
    if not _pool_slots.acquire(timeout=10):
        raise RuntimeError("Database connection pool exhausted")
    conn = None
    broken = False
    try:
        conn = _checkout_healthy(pool)
        conn.cursor_factory = psycopg2.extras.RealDictCursor
        try:
            yield conn
            conn.commit()
        except Exception as exc:
            if (
                isinstance(exc, (psycopg2.OperationalError, psycopg2.InterfaceError))
                or conn.closed
            ):
                broken = True
            else:
                try:
                    conn.rollback()
                except psycopg2.Error:
                    broken = True
            raise
    finally:
        if conn is not None:
            pool.putconn(conn, close=broken or bool(conn.closed))
        _pool_slots.release()

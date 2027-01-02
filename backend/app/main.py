import logging
from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta
from datetime import date as date_type
from decimal import ROUND_HALF_UP, Decimal
from typing import Annotated, Literal

import psycopg2.errors
from fastapi import Depends, FastAPI, HTTPException, Path, Request, Response, status
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import AfterValidator, BaseModel, ConfigDict, Field, StringConstraints

from . import config
from .auth import (
    BCRYPT_MAX_BYTES,
    REFRESH_TOKEN_EXPIRE_DAYS,
    burn_password_check,
    create_access_token,
    create_refresh_token,
    get_current_user,
    hash_password,
    hash_refresh_token,
    verify_password,
)
from .bodylimit import BodySizeLimitMiddleware
from .database import close_pool, get_conn, init_db
from .ratelimit import RateLimiter, client_ip

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(name)s: %(message)s",
)
logger = logging.getLogger("budgeter")

# NOTE: The AI CSV-import feature (POST /upload -> Claude categorisation) has
# been removed from the server entirely, not just hidden in the UI. There is
# deliberately no LLM client, no /upload route and no file-upload parsing in
# this service. tests/test_llm_disabled.py guards against it coming back.

DEFAULT_CATEGORIES = [
    "Dining Out",
    "Entertainment",
    "Health & Wellness",
    "Other",
    "Personal Care",
    "Shopping",
    "Tim Hortons",
    "Transport",
]

REFRESH_COOKIE = "refresh_token"

# Per-user row caps: accounts are free, so without these one script could grow
# the database without bound and make GET /transactions load millions of rows.
MAX_TRANSACTIONS_PER_USER = 20_000
MAX_BUDGETS_PER_USER = 100
MAX_ACCOUNTS_PER_USER = 50
MAX_PAYBACKS_PER_USER = 20_000
MAX_PAYBACKS_PER_REQUEST = 50

# How long a just-rotated refresh token still works, for tabs refreshing at once.
REFRESH_REUSE_GRACE = timedelta(seconds=30)

login_ip_limiter = RateLimiter(config.LOGIN_LIMIT_PER_IP, 5 * 60)
login_email_limiter = RateLimiter(config.LOGIN_LIMIT_PER_EMAIL, 15 * 60)
register_ip_limiter = RateLimiter(config.REGISTER_LIMIT_PER_IP, 60 * 60)
refresh_ip_limiter = RateLimiter(config.REFRESH_LIMIT_PER_IP, 60)
ALL_LIMITERS = (
    login_ip_limiter,
    login_email_limiter,
    register_ip_limiter,
    refresh_ip_limiter,
)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    init_db()
    logger.info("Database initialised (env=%s)", config.APP_ENV)
    yield
    close_pool()


app = FastAPI(
    title="Budgeter API",
    lifespan=lifespan,
    docs_url=None if config.IS_PROD else "/docs",
    redoc_url=None,
    openapi_url=None if config.IS_PROD else "/openapi.json",
)

app.add_middleware(BodySizeLimitMiddleware, max_bytes=config.MAX_BODY_BYTES)
app.add_middleware(
    CORSMiddleware,
    allow_origins=config.CORS_ORIGINS,
    allow_origin_regex=config.CORS_ORIGIN_REGEX,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Content-Type", "Authorization"],
    max_age=600,
)


@app.middleware("http")
async def harden(request: Request, call_next):
    length = request.headers.get("content-length")
    if length is not None:
        try:
            too_big = int(length) > config.MAX_BODY_BYTES
        except ValueError:
            return JSONResponse({"detail": "Invalid Content-Length."}, status_code=400)
        if too_big:
            return JSONResponse({"detail": "Request body too large."}, status_code=413)
    response = await call_next(request)
    h = response.headers
    h["X-Content-Type-Options"] = "nosniff"
    h["X-Frame-Options"] = "DENY"
    h["Referrer-Policy"] = "no-referrer"
    h["Content-Security-Policy"] = "default-src 'none'; frame-ancestors 'none'"
    h["Permissions-Policy"] = "camera=(), microphone=(), geolocation=()"
    h["Cache-Control"] = "no-store"
    if config.COOKIE_SECURE:
        h["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains"
    return response


@app.exception_handler(RequestValidationError)
async def validation_error(_request: Request, exc: RequestValidationError):
    # Never echo the rejected input back: it may be non-JSON-serialisable
    # (NaN/Infinity crash the default handler -> 500) and reflecting attacker
    # payloads is pointless. Field location + message is enough for the UI.
    errors = [
        {
            "loc": [str(p) for p in e.get("loc", ())],
            "msg": str(e.get("msg", "Invalid value")),
            "type": e.get("type", ""),
        }
        for e in exc.errors()
    ]
    return JSONResponse(
        {"detail": "Invalid request.", "errors": errors}, status_code=422
    )


@app.exception_handler(Exception)
async def unhandled(request: Request, exc: Exception):
    logger.exception("Unhandled error on %s %s", request.method, request.url.path)
    return JSONResponse({"detail": "Internal server error."}, status_code=500)


@app.get("/")
def root() -> dict[str, str]:
    return {"message": "Budgeter API is running"}


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


# ── Validation types ──────────────────────────────────────────────────────────
# Every inbound string is length-bounded and rejects control characters
# (including NUL, which Postgres TEXT cannot store). All SQL is parameterised;
# these constraints exist for data integrity and to keep the API surface tight.

_NO_CTRL = r"^[^\x00-\x1f\x7f]+$"


def _text(max_len: int):
    return Annotated[
        str,
        StringConstraints(
            strip_whitespace=True, min_length=1, max_length=max_len, pattern=_NO_CTRL
        ),
    ]


Merchant = _text(200)
CategoryName = _text(50)
DisplayName = _text(100)
PersonName = _text(100)


CENT = Decimal("0.01")


def _money_2dp(v: Decimal) -> Decimal:
    # Decimal, not float: round(2.675, 2) on a float gives 2.67.
    return v.quantize(CENT, rounding=ROUND_HALF_UP)


Money = Annotated[
    Decimal,
    Field(ge=CENT, le=Decimal(10_000_000), allow_inf_nan=False),
    AfterValidator(_money_2dp),
]


def _valid_iso_date(v: str) -> str:
    try:
        d = date_type.fromisoformat(v)
    except ValueError:
        raise ValueError("must be a real calendar date (YYYY-MM-DD)")
    if not (1900 <= d.year <= 2100):
        raise ValueError("year out of range")
    return d.isoformat()


IsoDate = Annotated[
    str,
    StringConstraints(strip_whitespace=True, pattern=r"^\d{4}-\d{2}-\d{2}$"),
    AfterValidator(_valid_iso_date),
]


def _lower(v: str) -> str:
    return v.lower()


Email = Annotated[
    str,
    StringConstraints(
        strip_whitespace=True,
        min_length=3,
        max_length=254,
        pattern=r"^[^@\s\x00-\x1f]+@[^@\s\x00-\x1f]+\.[^@\s\x00-\x1f]+$",
    ),
    AfterValidator(_lower),
]


def _password_policy(v: str) -> str:
    if "\x00" in v:
        raise ValueError("password contains invalid characters")
    if len(v.encode()) > BCRYPT_MAX_BYTES:
        raise ValueError(f"password must be at most {BCRYPT_MAX_BYTES} bytes")
    return v


NewPassword = Annotated[
    str,
    Field(min_length=8, max_length=BCRYPT_MAX_BYTES),
    AfterValidator(_password_policy),
]


DbId = Annotated[int, Path(ge=1, le=2_147_483_647)]
AccountId = Annotated[int, Field(ge=1, le=2_147_483_647)]


class StrictModel(BaseModel):
    # Unknown keys are rejected (e.g. {"user_id": 2} or crafted column names).
    model_config = ConfigDict(extra="forbid")


# ── Auth ──────────────────────────────────────────────────────────────────────


class RegisterIn(StrictModel):
    email: Email
    password: NewPassword
    name: PersonName


class LoginIn(StrictModel):
    email: Annotated[
        str,
        StringConstraints(strip_whitespace=True, min_length=1, max_length=254),
        AfterValidator(_lower),
    ]
    password: Annotated[str, Field(min_length=1, max_length=1024)]


def _set_refresh_cookie(response: Response, token: str, max_age: int) -> None:
    response.set_cookie(
        key=REFRESH_COOKIE,
        value=token,
        httponly=True,
        secure=config.COOKIE_SECURE,
        samesite=config.COOKIE_SAMESITE,
        max_age=max(0, max_age),
        path="/",
    )


def _clear_refresh_cookie(response: Response) -> None:
    response.delete_cookie(
        key=REFRESH_COOKIE,
        httponly=True,
        secure=config.COOKIE_SECURE,
        samesite=config.COOKIE_SAMESITE,
        path="/",
    )


def _issue_tokens(user_id: int, name: str, response: Response) -> dict:
    """Create an access + refresh token pair, persist the refresh token hash, and set it as an HttpOnly cookie."""
    refresh_token = create_refresh_token()
    expires_at = datetime.now(UTC) + timedelta(days=REFRESH_TOKEN_EXPIRE_DAYS)
    with get_conn() as conn, conn.cursor() as cur:
        cur.execute(
            "INSERT INTO refresh_tokens (user_id, token, expires_at) VALUES (%s, %s, %s)",
            (user_id, hash_refresh_token(refresh_token), expires_at),
        )
    _set_refresh_cookie(response, refresh_token, REFRESH_TOKEN_EXPIRE_DAYS * 86400)
    return {
        "access_token": create_access_token(user_id),
        "token_type": "bearer",
        "name": name,
    }


@app.post("/register", status_code=status.HTTP_201_CREATED)
def register(body: RegisterIn, request: Request, response: Response):
    register_ip_limiter.check(client_ip(request))
    try:
        with get_conn() as conn, conn.cursor() as cur:
            cur.execute("SELECT id FROM users WHERE lower(email) = %s", (body.email,))
            if cur.fetchone():
                raise HTTPException(status_code=409, detail="Email already registered.")
            cur.execute(
                "INSERT INTO users (email, hashed_password, name) VALUES (%s, %s, %s) RETURNING id",
                (body.email, hash_password(body.password), body.name),
            )
            user_id = cur.fetchone()["id"]
            for cat in DEFAULT_CATEGORIES:
                cur.execute(
                    "INSERT INTO categories (user_id, name) VALUES (%s, %s) ON CONFLICT DO NOTHING",
                    (user_id, cat),
                )
    except psycopg2.errors.UniqueViolation:
        raise HTTPException(status_code=409, detail="Email already registered.")
    logger.info("User registered (id=%s)", user_id)
    return _issue_tokens(user_id, body.name, response)


@app.post("/login")
def login(body: LoginIn, request: Request, response: Response):
    login_ip_limiter.check(client_ip(request))
    login_email_limiter.check(body.email)
    with get_conn() as conn, conn.cursor() as cur:
        cur.execute(
            "SELECT id, hashed_password, name FROM users WHERE lower(email) = %s ORDER BY id LIMIT 1",
            (body.email,),
        )
        row = cur.fetchone()
    if not row:
        burn_password_check()
        raise HTTPException(status_code=401, detail="Invalid email or password.")
    if not verify_password(body.password, row["hashed_password"]):
        raise HTTPException(status_code=401, detail="Invalid email or password.")
    logger.info("User logged in (id=%s)", row["id"])
    return _issue_tokens(row["id"], row["name"], response)


@app.post("/refresh")
def refresh(request: Request, response: Response):
    """Rotate the refresh token. A rotated token replayed within the grace window
    (two tabs refreshing at once) gets an access token; replayed later, it signals
    theft and every session of that user is revoked."""
    refresh_ip_limiter.check(client_ip(request))
    refresh_token = request.cookies.get(REFRESH_COOKIE)
    if not refresh_token or len(refresh_token) > 256:
        raise HTTPException(status_code=401, detail="No refresh token.")
    now = datetime.now(UTC)
    new_token: str | None = None
    with get_conn() as conn, conn.cursor() as cur:
        cur.execute("DELETE FROM refresh_tokens WHERE expires_at < %s", (now,))
        # Time maths stays in SQL: the columns are TIMESTAMP (no zone), stored and
        # compared in the session time zone, which is not necessarily UTC.
        cur.execute(
            """SELECT rt.id, rt.rotated_at IS NOT NULL AS rotated, rt.rotated_at >= %s AS in_grace,
                      EXTRACT(EPOCH FROM rt.expires_at - %s::timestamptz)::int AS seconds_left,
                      u.id AS user_id, u.name
                   FROM refresh_tokens rt JOIN users u ON u.id = rt.user_id
                   WHERE rt.token = %s AND rt.expires_at >= %s
                   FOR UPDATE OF rt""",
            (now - REFRESH_REUSE_GRACE, now, hash_refresh_token(refresh_token), now),
        )
        row = cur.fetchone()
        if row is None:
            outcome = "invalid"
        elif not row["rotated"]:
            outcome = "rotated"
            new_token = create_refresh_token()
            cur.execute(
                "UPDATE refresh_tokens SET rotated_at = %s WHERE id = %s",
                (now, row["id"]),
            )
            # The new token keeps the old expiry, so a session still ends 7 days after sign-in.
            cur.execute(
                """INSERT INTO refresh_tokens (user_id, token, expires_at)
                   SELECT user_id, %s, expires_at FROM refresh_tokens WHERE id = %s""",
                (hash_refresh_token(new_token), row["id"]),
            )
        elif row["in_grace"]:
            outcome = "concurrent"
        else:
            outcome = "reused"
            cur.execute(
                "DELETE FROM refresh_tokens WHERE user_id = %s", (row["user_id"],)
            )
    # Raised after the block so the revocation above is committed, not rolled back.
    if outcome == "reused":
        logger.warning(
            "Refresh token reuse detected; revoked all sessions (user id=%s)",
            row["user_id"],
        )
        _clear_refresh_cookie(response)
        raise HTTPException(
            status_code=401, detail="Session revoked. Please sign in again."
        )
    if outcome == "invalid":
        raise HTTPException(status_code=401, detail="Invalid or expired refresh token.")
    if new_token is not None:
        _set_refresh_cookie(response, new_token, row["seconds_left"])
    return {
        "access_token": create_access_token(row["user_id"]),
        "token_type": "bearer",
        "name": row["name"],
    }


@app.post("/logout")
def logout(request: Request, response: Response):
    # Authenticated by the refresh cookie itself (SameSite=Strict, HttpOnly),
    # so logout still works when the short-lived access token has expired.
    refresh_token = request.cookies.get(REFRESH_COOKIE)
    if refresh_token and len(refresh_token) <= 256:
        with get_conn() as conn, conn.cursor() as cur:
            cur.execute(
                "DELETE FROM refresh_tokens WHERE token = %s",
                (hash_refresh_token(refresh_token),),
            )
    _clear_refresh_cookie(response)
    return {"message": "Logged out."}


@app.get("/me")
def me(user_id: int = Depends(get_current_user)):
    with get_conn() as conn, conn.cursor() as cur:
        cur.execute("SELECT name FROM users WHERE id = %s", (user_id,))
        row = cur.fetchone()
    if not row:
        raise HTTPException(status_code=401, detail="Invalid or expired token")
    return {"name": row["name"]}


# ── Budgets ───────────────────────────────────────────────────────────────────


class BudgetIn(StrictModel):
    category: CategoryName
    monthly_limit: Money


@app.get("/budgets")
def get_budgets(user_id: int = Depends(get_current_user)):
    with get_conn() as conn, conn.cursor() as cur:
        cur.execute(
            "SELECT category, monthly_limit FROM budgets WHERE user_id = %s",
            (user_id,),
        )
        rows = cur.fetchall()
    return {r["category"]: float(r["monthly_limit"]) for r in rows}


@app.post("/budgets")
def upsert_budget(budget: BudgetIn, user_id: int = Depends(get_current_user)):
    with get_conn() as conn, conn.cursor() as cur:
        cur.execute(
            "SELECT count(*) AS n, bool_or(category = %s) AS present FROM budgets WHERE user_id = %s",
            (budget.category, user_id),
        )
        row = cur.fetchone()
        if not row["present"] and row["n"] >= MAX_BUDGETS_PER_USER:
            raise HTTPException(
                status_code=400,
                detail=f"Budget limit reached ({MAX_BUDGETS_PER_USER}).",
            )
        cur.execute(
            """INSERT INTO budgets (user_id, category, monthly_limit) VALUES (%s, %s, %s)
               ON CONFLICT (user_id, category) DO UPDATE SET monthly_limit = EXCLUDED.monthly_limit""",
            (user_id, budget.category, budget.monthly_limit),
        )
    return {"category": budget.category, "monthly_limit": budget.monthly_limit}


@app.delete("/budgets/{category:path}")
def delete_budget(category: str, user_id: int = Depends(get_current_user)):
    if len(category) > 50:
        raise HTTPException(status_code=422, detail="Category name too long.")
    with get_conn() as conn, conn.cursor() as cur:
        cur.execute(
            "DELETE FROM budgets WHERE user_id = %s AND category = %s",
            (user_id, category),
        )
    return {"deleted": category}


# ── Categories ────────────────────────────────────────────────────────────────


class CategoryIn(StrictModel):
    name: CategoryName


@app.get("/categories")
def get_categories(user_id: int = Depends(get_current_user)):
    with get_conn() as conn, conn.cursor() as cur:
        cur.execute(
            "SELECT name FROM categories WHERE user_id = %s ORDER BY name",
            (user_id,),
        )
        rows = cur.fetchall()
    return [r["name"] for r in rows]


@app.post("/categories", status_code=status.HTTP_201_CREATED)
def add_category(cat: CategoryIn, user_id: int = Depends(get_current_user)):
    with get_conn() as conn, conn.cursor() as cur:
        cur.execute(
            "SELECT count(*) AS n FROM categories WHERE user_id = %s", (user_id,)
        )
        if cur.fetchone()["n"] >= 100:
            raise HTTPException(status_code=400, detail="Category limit reached (100).")
        cur.execute(
            "INSERT INTO categories (user_id, name) VALUES (%s, %s) ON CONFLICT DO NOTHING",
            (user_id, cat.name),
        )
    return {"name": cat.name}


@app.delete("/categories/{name:path}")
def delete_category(name: str, user_id: int = Depends(get_current_user)):
    if len(name) > 50:
        raise HTTPException(status_code=422, detail="Category name too long.")
    with get_conn() as conn, conn.cursor() as cur:
        cur.execute(
            "DELETE FROM categories WHERE user_id = %s AND name = %s",
            (user_id, name),
        )
        cur.execute(
            "DELETE FROM budgets WHERE user_id = %s AND category = %s",
            (user_id, name),
        )
    return {"deleted": name}


# ── Transactions ──────────────────────────────────────────────────────────────


class TransactionIn(StrictModel):
    date: IsoDate
    merchant: Merchant
    amount: Money
    category: CategoryName
    account_id: AccountId | None = None


class TransactionUpdate(StrictModel):
    category: CategoryName | None = None
    merchant: Merchant | None = None
    amount: Money | None = None
    date: IsoDate | None = None
    account_id: AccountId | None = None


# Column names interpolated into UPDATE ... SET are taken ONLY from these
# constant allowlists, never from request keys; values are always bound params.
_ALLOWED_TX_FIELDS = ("category", "merchant", "amount", "date", "account_id")
_ALLOWED_ACCOUNT_FIELDS = ("name", "kind")
_ALLOWED_FC_FIELDS = ("display_name", "merchant_pattern", "monthly_amount")

_DUPLICATE_TXN = "A transaction with this date, merchant, and amount already exists."


def _payback_out(r: dict) -> dict:
    return {
        "id": r["id"],
        "amount": float(r["amount"]),
        "date": r["date"],
        "from_name": r["from_name"],
    }


def _txn_out(r: dict, paybacks: list[dict] | None = None) -> dict:
    paybacks = paybacks or []
    paid_back = sum((p["amount"] for p in paybacks), Decimal(0))
    return {
        "id": r["id"],
        "date": r["date"],
        "merchant": r["merchant"],
        "amount": float(r["amount"]),
        "net_amount": float(r["amount"] - paid_back),
        "category": r["category"],
        "account_id": r["account_id"],
        "paybacks": [_payback_out(p) for p in paybacks],
    }


_PAYBACK_COLS = "id, transaction_id, amount, date, from_name"


def _paybacks_by_txn(
    cur, user_id: int, txn_id: int | None = None
) -> dict[int, list[dict]]:
    sql = f"SELECT {_PAYBACK_COLS} FROM paybacks WHERE user_id = %s"
    params: list[int] = [user_id]
    if txn_id is not None:
        sql += " AND transaction_id = %s"
        params.append(txn_id)
    cur.execute(sql + " ORDER BY date, id", params)
    grouped: dict[int, list[dict]] = {}
    for p in cur.fetchall():
        grouped.setdefault(p["transaction_id"], []).append(p)
    return grouped


def _require_own_account(cur, account_id: int, user_id: int) -> None:
    cur.execute(
        "SELECT 1 FROM accounts WHERE id = %s AND user_id = %s", (account_id, user_id)
    )
    if not cur.fetchone():
        raise HTTPException(status_code=400, detail="Card not found.")


@app.get("/transactions")
def get_transactions(user_id: int = Depends(get_current_user)):
    with get_conn() as conn, conn.cursor() as cur:
        cur.execute(
            "SELECT id, date, merchant, amount, category, account_id FROM transactions WHERE user_id = %s ORDER BY date DESC, id DESC",
            (user_id,),
        )
        rows = cur.fetchall()
        paybacks = _paybacks_by_txn(cur, user_id)
    return [_txn_out(r, paybacks.get(r["id"])) for r in rows]


@app.post("/transactions", status_code=status.HTTP_200_OK)
def add_transaction(txn: TransactionIn, user_id: int = Depends(get_current_user)):
    with get_conn() as conn, conn.cursor() as cur:
        cur.execute(
            "SELECT count(*) AS n FROM transactions WHERE user_id = %s", (user_id,)
        )
        if cur.fetchone()["n"] >= MAX_TRANSACTIONS_PER_USER:
            raise HTTPException(
                status_code=400,
                detail=f"Transaction limit reached ({MAX_TRANSACTIONS_PER_USER}).",
            )
        if txn.account_id is not None:
            _require_own_account(cur, txn.account_id, user_id)
        cur.execute(
            """INSERT INTO transactions (user_id, date, merchant, amount, category, account_id)
               VALUES (%s, %s, %s, %s, %s, %s)
               ON CONFLICT (user_id, date, merchant, amount) DO NOTHING
               RETURNING id, date, merchant, amount, category, account_id""",
            (user_id, txn.date, txn.merchant, txn.amount, txn.category, txn.account_id),
        )
        result = cur.fetchone()
    if not result:
        raise HTTPException(status_code=409, detail=_DUPLICATE_TXN)
    return _txn_out(result)


@app.patch("/transactions/{txn_id}")
def update_transaction(
    txn_id: DbId, body: TransactionUpdate, user_id: int = Depends(get_current_user)
):
    updates = {
        f: getattr(body, f) for f in _ALLOWED_TX_FIELDS if getattr(body, f) is not None
    }
    if not updates:
        raise HTTPException(status_code=400, detail="No fields to update.")
    set_clause = ", ".join(f"{k} = %s" for k in updates)
    values = list(updates.values()) + [txn_id, user_id]
    try:
        with get_conn() as conn, conn.cursor() as cur:
            if body.account_id is not None:
                _require_own_account(cur, body.account_id, user_id)
            cur.execute(
                f"UPDATE transactions SET {set_clause} WHERE id = %s AND user_id = %s "
                "RETURNING id, date, merchant, amount, category, account_id",
                values,
            )
            row = cur.fetchone()
            if not row:
                raise HTTPException(status_code=404, detail="Transaction not found.")
            paybacks = _paybacks_by_txn(cur, user_id, txn_id).get(txn_id, [])
            if sum((p["amount"] for p in paybacks), Decimal(0)) > row["amount"]:
                raise HTTPException(status_code=400, detail=_PAYBACK_TOO_BIG)
    except psycopg2.errors.UniqueViolation:
        raise HTTPException(status_code=409, detail=_DUPLICATE_TXN)
    return _txn_out(row, paybacks)


@app.delete("/transactions/{txn_id}")
def delete_transaction(txn_id: DbId, user_id: int = Depends(get_current_user)):
    with get_conn() as conn, conn.cursor() as cur:
        cur.execute(
            "DELETE FROM transactions WHERE id = %s AND user_id = %s RETURNING id",
            (txn_id, user_id),
        )
        if not cur.fetchone():
            raise HTTPException(status_code=404, detail="Transaction not found.")
    return {"deleted": txn_id}


# ── Paybacks ─────────────────────────────────────────────────────────────────

_PAYBACK_TOO_BIG = "Paybacks can't add up to more than the purchase."
PersonLabel = _text(100)


class PaybackIn(StrictModel):
    amount: Money
    date: IsoDate
    from_name: PersonLabel | None = None


class PaybacksIn(StrictModel):
    items: Annotated[
        list[PaybackIn], Field(min_length=1, max_length=MAX_PAYBACKS_PER_REQUEST)
    ]


@app.post("/transactions/{txn_id}/paybacks", status_code=status.HTTP_201_CREATED)
def add_paybacks(
    txn_id: DbId, body: PaybacksIn, user_id: int = Depends(get_current_user)
):
    """Adds every item or none, so a split is never half-recorded."""
    with get_conn() as conn, conn.cursor() as cur:
        cur.execute(
            "SELECT id, date, merchant, amount, category, account_id FROM transactions "
            "WHERE id = %s AND user_id = %s FOR UPDATE",
            (txn_id, user_id),
        )
        txn = cur.fetchone()
        if not txn:
            raise HTTPException(status_code=404, detail="Transaction not found.")
        cur.execute("SELECT count(*) AS n FROM paybacks WHERE user_id = %s", (user_id,))
        if cur.fetchone()["n"] + len(body.items) > MAX_PAYBACKS_PER_USER:
            raise HTTPException(
                status_code=400,
                detail=f"Payback limit reached ({MAX_PAYBACKS_PER_USER}).",
            )
        existing = _paybacks_by_txn(cur, user_id, txn_id).get(txn_id, [])
        total = sum((p["amount"] for p in existing), Decimal(0)) + sum(
            (i.amount for i in body.items), Decimal(0)
        )
        if total > txn["amount"]:
            raise HTTPException(status_code=400, detail=_PAYBACK_TOO_BIG)
        for item in body.items:
            cur.execute(
                "INSERT INTO paybacks (user_id, transaction_id, amount, date, from_name) "
                "VALUES (%s, %s, %s, %s, %s)",
                (user_id, txn_id, item.amount, item.date, item.from_name),
            )
        paybacks = _paybacks_by_txn(cur, user_id, txn_id).get(txn_id, [])
    return _txn_out(txn, paybacks)


@app.delete("/paybacks/{payback_id}")
def delete_payback(payback_id: DbId, user_id: int = Depends(get_current_user)):
    with get_conn() as conn, conn.cursor() as cur:
        cur.execute(
            "DELETE FROM paybacks WHERE id = %s AND user_id = %s RETURNING id",
            (payback_id, user_id),
        )
        if not cur.fetchone():
            raise HTTPException(status_code=404, detail="Payback not found.")
    return {"deleted": payback_id}


# ── Cards ─────────────────────────────────────────────────────────────────────

AccountName = _text(50)
AccountKind = Literal["credit", "debit"]
_DUPLICATE_ACCOUNT = "A card with this name already exists."


class AccountIn(StrictModel):
    name: AccountName
    kind: AccountKind


class AccountUpdate(StrictModel):
    name: AccountName | None = None
    kind: AccountKind | None = None


def _account_out(r: dict) -> dict:
    return {"id": r["id"], "name": r["name"], "kind": r["kind"]}


@app.get("/accounts")
def get_accounts(user_id: int = Depends(get_current_user)):
    with get_conn() as conn, conn.cursor() as cur:
        cur.execute(
            "SELECT id, name, kind FROM accounts WHERE user_id = %s ORDER BY name",
            (user_id,),
        )
        rows = cur.fetchall()
    return [_account_out(r) for r in rows]


@app.post("/accounts", status_code=status.HTTP_201_CREATED)
def create_account(body: AccountIn, user_id: int = Depends(get_current_user)):
    with get_conn() as conn, conn.cursor() as cur:
        cur.execute("SELECT count(*) AS n FROM accounts WHERE user_id = %s", (user_id,))
        if cur.fetchone()["n"] >= MAX_ACCOUNTS_PER_USER:
            raise HTTPException(
                status_code=400, detail=f"Card limit reached ({MAX_ACCOUNTS_PER_USER})."
            )
        cur.execute(
            """INSERT INTO accounts (user_id, name, kind) VALUES (%s, %s, %s)
               ON CONFLICT (user_id, name) DO NOTHING
               RETURNING id, name, kind""",
            (user_id, body.name, body.kind),
        )
        row = cur.fetchone()
    if not row:
        raise HTTPException(status_code=409, detail=_DUPLICATE_ACCOUNT)
    return _account_out(row)


@app.patch("/accounts/{account_id}")
def update_account(
    account_id: DbId, body: AccountUpdate, user_id: int = Depends(get_current_user)
):
    updates = {
        f: getattr(body, f)
        for f in _ALLOWED_ACCOUNT_FIELDS
        if getattr(body, f) is not None
    }
    if not updates:
        raise HTTPException(status_code=400, detail="No fields to update.")
    set_clause = ", ".join(f"{k} = %s" for k in updates)
    values = list(updates.values()) + [account_id, user_id]
    try:
        with get_conn() as conn, conn.cursor() as cur:
            cur.execute(
                f"UPDATE accounts SET {set_clause} WHERE id = %s AND user_id = %s "
                "RETURNING id, name, kind",
                values,
            )
            row = cur.fetchone()
    except psycopg2.errors.UniqueViolation:
        raise HTTPException(status_code=409, detail=_DUPLICATE_ACCOUNT)
    if not row:
        raise HTTPException(status_code=404, detail="Card not found.")
    return _account_out(row)


@app.delete("/accounts/{account_id}")
def delete_account(account_id: DbId, user_id: int = Depends(get_current_user)):
    with get_conn() as conn, conn.cursor() as cur:
        cur.execute(
            "DELETE FROM accounts WHERE id = %s AND user_id = %s RETURNING id",
            (account_id, user_id),
        )
        if not cur.fetchone():
            raise HTTPException(status_code=404, detail="Card not found.")
    return {"deleted": account_id}


# ── Fixed Costs ───────────────────────────────────────────────────────────────


class FixedCostIn(StrictModel):
    display_name: DisplayName
    merchant_pattern: Merchant
    monthly_amount: Money


class FixedCostUpdate(StrictModel):
    display_name: DisplayName | None = None
    merchant_pattern: Merchant | None = None
    monthly_amount: Money | None = None


def _fc_out(r: dict) -> dict:
    return {
        "id": r["id"],
        "display_name": r["display_name"],
        "merchant_pattern": r["merchant_pattern"],
        "monthly_amount": float(r["monthly_amount"]),
    }


@app.get("/fixed-costs")
def get_fixed_costs(user_id: int = Depends(get_current_user)):
    with get_conn() as conn, conn.cursor() as cur:
        cur.execute(
            "SELECT id, display_name, merchant_pattern, monthly_amount FROM fixed_costs WHERE user_id = %s ORDER BY monthly_amount DESC, id",
            (user_id,),
        )
        rows = cur.fetchall()
    items = [_fc_out(r) for r in rows]
    total = float(sum((r["monthly_amount"] for r in rows), Decimal(0)))
    return {"items": items, "total": total}


@app.post("/fixed-costs", status_code=status.HTTP_201_CREATED)
def create_fixed_cost(body: FixedCostIn, user_id: int = Depends(get_current_user)):
    with get_conn() as conn, conn.cursor() as cur:
        cur.execute(
            "SELECT count(*) AS n FROM fixed_costs WHERE user_id = %s", (user_id,)
        )
        if cur.fetchone()["n"] >= 200:
            raise HTTPException(
                status_code=400, detail="Fixed cost limit reached (200)."
            )
        cur.execute(
            """INSERT INTO fixed_costs (user_id, display_name, merchant_pattern, monthly_amount)
               VALUES (%s, %s, %s, %s) RETURNING id, display_name, merchant_pattern, monthly_amount""",
            (
                user_id,
                body.display_name,
                body.merchant_pattern,
                body.monthly_amount,
            ),
        )
        row = cur.fetchone()
    return _fc_out(row)


@app.patch("/fixed-costs/{fc_id}")
def update_fixed_cost(
    fc_id: DbId, body: FixedCostUpdate, user_id: int = Depends(get_current_user)
):
    updates = {
        f: getattr(body, f) for f in _ALLOWED_FC_FIELDS if getattr(body, f) is not None
    }
    if not updates:
        raise HTTPException(status_code=400, detail="No fields to update.")
    set_clause = ", ".join(f"{k} = %s" for k in updates)
    values = list(updates.values()) + [fc_id, user_id]
    with get_conn() as conn, conn.cursor() as cur:
        cur.execute(
            f"UPDATE fixed_costs SET {set_clause} WHERE id = %s AND user_id = %s RETURNING id",
            values,
        )
        if not cur.fetchone():
            raise HTTPException(status_code=404, detail="Fixed cost not found.")
    return {"ok": True}


@app.delete("/fixed-costs/{fc_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_fixed_cost(fc_id: DbId, user_id: int = Depends(get_current_user)):
    with get_conn() as conn, conn.cursor() as cur:
        cur.execute(
            "DELETE FROM fixed_costs WHERE id = %s AND user_id = %s",
            (fc_id, user_id),
        )
    return Response(status_code=status.HTTP_204_NO_CONTENT)

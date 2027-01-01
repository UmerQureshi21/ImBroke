"""Centralised, validated runtime configuration.

Everything environment-dependent lives here so production guarantees are
enforced in one place at import time (fail fast on a bad deploy rather than
serving traffic in an insecure state).
"""

import os

from dotenv import load_dotenv

load_dotenv()

APP_ENV = os.getenv("APP_ENV", "development").strip().lower()
IS_PROD = APP_ENV == "production"

FRONTEND_URL = os.getenv("FRONTEND_URL", "http://localhost:5175").rstrip("/")

SECRET_KEY = os.getenv("SECRET_KEY", "")
if not SECRET_KEY:
    raise RuntimeError("SECRET_KEY environment variable is not set")
if IS_PROD and len(SECRET_KEY) < 32:
    raise RuntimeError("SECRET_KEY must be at least 32 characters in production")
if IS_PROD and not FRONTEND_URL.startswith("https://"):
    raise RuntimeError("FRONTEND_URL must be https:// in production")

# Refresh cookie. The frontend is expected to reach the API same-site (Vercel
# rewrites /api/* to the backend), so the cookie is first-party and can be
# SameSite=Strict, which also makes /refresh and /logout immune to CSRF.
COOKIE_SECURE = FRONTEND_URL.startswith("https://")
COOKIE_SAMESITE = os.getenv("COOKIE_SAMESITE", "strict").strip().lower()
if COOKIE_SAMESITE not in {"strict", "lax", "none"}:
    raise RuntimeError("COOKIE_SAMESITE must be one of strict, lax, none")
if COOKIE_SAMESITE == "none" and not COOKIE_SECURE:
    raise RuntimeError("COOKIE_SAMESITE=none requires an https FRONTEND_URL")

# Cloudflare Turnstile bot check on sign-up (and on login once an email is rate
# limited). Optional in development and tests, where the check is skipped.
TURNSTILE_SECRET_KEY = os.getenv("TURNSTILE_SECRET_KEY", "").strip()
if IS_PROD and not TURNSTILE_SECRET_KEY:
    raise RuntimeError("TURNSTILE_SECRET_KEY must be set in production")

# CORS: only the configured frontend in prod; any localhost port in dev.
CORS_ORIGINS = [FRONTEND_URL]
CORS_ORIGIN_REGEX = None if IS_PROD else r"^http://(localhost|127\.0\.0\.1):\d+$"

# Request body cap for the JSON API (no file uploads are accepted).
MAX_BODY_BYTES = int(os.getenv("MAX_BODY_BYTES", str(64 * 1024)))

# Rate limits (per process). Tunable via env without a redeploy of code.
# Railway sees every request proxied by Vercel as coming from a Vercel egress
# IP, so the per-IP limits below are shared by all users of the site. Real
# per-client limits on /login and /register live in the Vercel firewall; these
# are ceilings high enough that normal traffic can't lock everyone out, while
# still capping scripts that hit the Railway URL directly.
LOGIN_LIMIT_PER_IP = int(os.getenv("LOGIN_LIMIT_PER_IP", "300"))  # per 5 min
LOGIN_LIMIT_PER_EMAIL = int(os.getenv("LOGIN_LIMIT_PER_EMAIL", "10"))  # per 15 min
REGISTER_LIMIT_PER_IP = int(os.getenv("REGISTER_LIMIT_PER_IP", "50"))  # per hour
REFRESH_LIMIT_PER_IP = int(os.getenv("REFRESH_LIMIT_PER_IP", "600"))  # per min

"""Cloudflare Turnstile bot checks for sign-up, and for login once an email is rate limited."""

from __future__ import annotations

import json
import logging
import urllib.error
import urllib.parse
import urllib.request

from fastapi import HTTPException

from . import config

VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify"
VERIFY_TIMEOUT_SECONDS = 5

logger = logging.getLogger("budgeter")


def enabled() -> bool:
    return bool(config.TURNSTILE_SECRET_KEY)


def require(token: str | None) -> None:
    """Raise unless the request carries a valid Turnstile token. No-op when Turnstile isn't configured (dev, tests)."""
    if not enabled():
        return
    if not token:
        raise HTTPException(status_code=428, detail="Please complete the bot check.")
    if not _verify(token):
        raise HTTPException(
            status_code=403, detail="Bot check failed. Please try again."
        )


def _verify(token: str) -> bool:
    # remoteip is left out: behind Vercel the backend only sees Vercel's egress IP.
    data = urllib.parse.urlencode(
        {"secret": config.TURNSTILE_SECRET_KEY, "response": token}
    ).encode()
    request = urllib.request.Request(VERIFY_URL, data=data, method="POST")
    try:
        with urllib.request.urlopen(
            request, timeout=VERIFY_TIMEOUT_SECONDS
        ) as response:
            result = json.load(response)
    except (urllib.error.URLError, TimeoutError, ValueError) as exc:
        # Fail closed: without verification a bot could sign up freely.
        logger.error("Turnstile verification unavailable: %s", exc)
        raise HTTPException(
            status_code=503,
            detail="Bot check is unavailable. Please try again shortly.",
        ) from exc
    return result.get("success") is True

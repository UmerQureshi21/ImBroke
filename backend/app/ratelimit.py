"""Small in-process sliding-window rate limiter.

Limits are per worker process, so the effective ceiling is limit x workers.
That is acceptable for brute-force protection on a small deployment; move to
Redis if the API is scaled horizontally.
"""

import threading
import time
from collections import deque

from fastapi import HTTPException, Request

_MAX_KEYS = 50_000


class RateLimiter:
    def __init__(self, limit: int, window_seconds: float):
        self.limit = limit
        self.window = window_seconds
        self._hits: dict[str, deque[float]] = {}
        self._lock = threading.Lock()

    def hit(self, key: str) -> bool:
        """Record a hit; return False if the key is over its limit."""
        now = time.monotonic()
        cutoff = now - self.window
        with self._lock:
            if len(self._hits) > _MAX_KEYS:
                self._prune(cutoff)
            q = self._hits.setdefault(key, deque())
            while q and q[0] <= cutoff:
                q.popleft()
            if len(q) >= self.limit:
                return False
            q.append(now)
            return True

    def check(self, key: str) -> None:
        if not self.hit(key):
            raise HTTPException(
                status_code=429,
                detail="Too many attempts. Please wait and try again.",
                headers={"Retry-After": str(int(self.window))},
            )

    def reset(self) -> None:
        with self._lock:
            self._hits.clear()

    def _prune(self, cutoff: float) -> None:
        for k in [k for k, q in self._hits.items() if not q or q[-1] <= cutoff]:
            del self._hits[k]


def client_ip(request: Request) -> str:
    # Behind Vercel -> Railway the original client is the left-most
    # X-Forwarded-For entry. Fall back to the socket peer for direct hits.
    xff = request.headers.get("x-forwarded-for")
    if xff:
        first = xff.split(",")[0].strip()
        if first:
            return first[:64]
    return request.client.host if request.client else "unknown"

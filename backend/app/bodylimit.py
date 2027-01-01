"""Cap request bodies by counting bytes as they stream in.

The Content-Length check in main.harden misses chunked requests, which carry no
Content-Length, so without this a client could make the server buffer and
parse a body of any size.
"""

from __future__ import annotations

from fastapi import HTTPException
from starlette.types import ASGIApp, Message, Receive, Scope, Send


class BodySizeLimitMiddleware:
    def __init__(self, app: ASGIApp, max_bytes: int) -> None:
        self.app = app
        self.max_bytes = max_bytes

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        received = 0

        async def limited_receive() -> Message:
            nonlocal received
            message = await receive()
            if message["type"] == "http.request":
                received += len(message.get("body", b""))
                if received > self.max_bytes:
                    # Raised while FastAPI reads the body, so it becomes a 413 response.
                    raise HTTPException(
                        status_code=413, detail="Request body too large."
                    )
            return message

        await self.app(scope, limited_receive, send)

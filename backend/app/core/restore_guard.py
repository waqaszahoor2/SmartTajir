import asyncio
from contextlib import asynccontextmanager
from collections.abc import AsyncIterator
from typing import Any


class RestoreCoordinator:
    def __init__(self) -> None:
        self._condition = asyncio.Condition()
        self._active_requests = 0
        self._waiting_restores = 0
        self._restore_active = False

    @asynccontextmanager
    async def request(self) -> AsyncIterator[None]:
        async with self._condition:
            await self._condition.wait_for(
                lambda: not self._restore_active and self._waiting_restores == 0
            )
            self._active_requests += 1
        try:
            yield
        finally:
            async with self._condition:
                self._active_requests -= 1
                if self._active_requests == 0:
                    self._condition.notify_all()

    @asynccontextmanager
    async def restore(self) -> AsyncIterator[None]:
        async with self._condition:
            self._waiting_restores += 1
            try:
                await self._condition.wait_for(
                    lambda: not self._restore_active and self._active_requests == 0
                )
            except BaseException:
                self._waiting_restores -= 1
                self._condition.notify_all()
                raise
            self._waiting_restores -= 1
            self._restore_active = True
        try:
            yield
        finally:
            async with self._condition:
                self._restore_active = False
                self._condition.notify_all()


class RestoreCoordinationMiddleware:
    def __init__(self, app: Any, coordinator: RestoreCoordinator) -> None:
        self.app = app
        self.coordinator = coordinator

    async def __call__(self, scope: dict, receive: Any, send: Any) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        path = scope["path"]
        is_production_restore = (
            scope["method"] == "POST"
            and path.startswith("/api/v1/backups/")
            and path.endswith("/restore-production")
        )
        guard = self.coordinator.restore if is_production_restore else self.coordinator.request
        async with guard():
            await self.app(scope, receive, send)

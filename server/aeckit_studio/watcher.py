"""Async filesystem watcher publishing workspace changes to EventBus."""

from __future__ import annotations

import asyncio
from pathlib import Path
from typing import Optional

from .events import EventBus
from .store import LocalFsWorkspaceStore, is_ignored_name


class WorkspaceWatcher:
    """Watches the local workspace directory and emits file_changed events."""

    def __init__(self, store: LocalFsWorkspaceStore, bus: EventBus) -> None:
        self._store = store
        self._bus = bus
        self._stop_event = asyncio.Event()
        self._task: Optional[asyncio.Task[None]] = None

    def start(self) -> None:
        if self._task is None:
            self._stop_event.clear()
            self._task = asyncio.create_task(self._run())

    async def stop(self) -> None:
        self._stop_event.set()
        if self._task is not None:
            self._task.cancel()
            try:
                await self._task
            except asyncio.CancelledError:
                pass
            self._task = None

    def _should_watch(self, change: object, path_str: str) -> bool:
        try:
            rel = Path(path_str).resolve().relative_to(self._store.root)
        except ValueError:
            return False
        for part in rel.parts:
            if is_ignored_name(part, include_hidden=True):
                return False
        return True

    async def _run(self) -> None:
        try:
            from watchfiles import Change, awatch
        except ImportError:
            return

        kind_map = {
            Change.added: "created",
            Change.modified: "modified",
            Change.deleted: "deleted",
        }

        async for changes in awatch(
            self._store.root,
            watch_filter=self._should_watch,
            stop_event=self._stop_event,
            debounce=250,
        ):
            payload = []
            for change_type, raw_path in changes:
                try:
                    rel = Path(raw_path).resolve().relative_to(self._store.root).as_posix()
                except ValueError:
                    continue
                payload.append(
                    {
                        "path": rel,
                        "change": kind_map.get(change_type, "modified"),
                    }
                )
            if payload:
                await self._bus.publish(
                    {
                        "type": "workspace.files_changed",
                        "changes": payload,
                    }
                )

"""AgentBackend abstraction and multi-session Gemini CLI streaming implementation."""

from __future__ import annotations

import asyncio
import json
import os
import shutil
import time
import uuid
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional, Protocol

from .events import EventBus
from .store import LocalFsWorkspaceStore


class AgentBackend(Protocol):
    """Protocol for pluggable local/API agent backends."""

    @property
    def backend_id(self) -> str: ...

    def status(self) -> Dict[str, Any]: ...

    async def create_session(self, title: Optional[str] = None) -> Dict[str, Any]: ...

    async def delete_session(self, session_id: str) -> None: ...

    async def send_prompt(
        self,
        prompt: str,
        session_id: Optional[str] = None,
        approval_mode: str = "auto_edit",
        model: Optional[str] = None,
    ) -> Dict[str, Any]: ...

    async def stop(self, session_id: Optional[str] = None) -> None: ...

    async def reset(self, session_id: Optional[str] = None) -> None: ...


@dataclass
class ChatSession:
    id: str
    title: str
    created_at: float = field(default_factory=time.time)
    updated_at: float = field(default_factory=time.time)
    gemini_session_id: Optional[str] = None
    approval_mode: str = "auto_edit"
    model: Optional[str] = None
    running: bool = False
    messages: List[Dict[str, Any]] = field(default_factory=list)
    terminal_lines: List[Dict[str, Any]] = field(default_factory=list)
    process: Optional[asyncio.subprocess.Process] = None
    task: Optional[asyncio.Task[None]] = None

    def to_dict(self) -> Dict[str, Any]:
        return {
            "id": self.id,
            "title": self.title,
            "createdAt": self.created_at,
            "updatedAt": self.updated_at,
            "geminiSessionId": self.gemini_session_id,
            "approvalMode": self.approval_mode,
            "model": self.model,
            "running": self.running,
            "messages": self.messages,
            "terminal": self.terminal_lines[-500:],
        }


class GeminiCliBackend:
    """Runs multiple independent background `gemini` CLI sessions against the workspace."""

    def __init__(self, store: LocalFsWorkspaceStore, bus: EventBus) -> None:
        self._store = store
        self._bus = bus
        self._counter = 0
        self._sessions: Dict[str, ChatSession] = {}
        self._active_session_id: str = ""
        self._create_session_sync()

    @property
    def backend_id(self) -> str:
        return "gemini-cli"

    def _gemini_bin(self) -> Optional[str]:
        return shutil.which("gemini")

    def _create_session_sync(self, title: Optional[str] = None) -> ChatSession:
        self._counter += 1
        sid = uuid.uuid4().hex[:10]
        session = ChatSession(
            id=sid,
            title=title.strip() if title and title.strip() else f"Session {self._counter}",
        )
        self._sessions[sid] = session
        self._active_session_id = sid
        return session

    def get_session(self, session_id: Optional[str] = None) -> ChatSession:
        target_id = session_id or self._active_session_id
        session = self._sessions.get(target_id)
        if session is None:
            if not self._sessions:
                return self._create_session_sync()
            raise KeyError(f"Chat session not found: {target_id}")
        return session

    def status(self) -> Dict[str, Any]:
        active = self.get_session()
        return {
            "backend": self.backend_id,
            "available": self._gemini_bin() is not None,
            "binaryPath": self._gemini_bin(),
            "activeSessionId": active.id,
            "running": any(s.running for s in self._sessions.values()),
            "sessions": [s.to_dict() for s in self._sessions.values()],
        }

    def _build_env(self) -> Dict[str, str]:
        env = os.environ.copy()
        venv_bin = self._store.detect_venv_bin()
        if venv_bin is not None:
            env["VIRTUAL_ENV"] = str(venv_bin.parent)
            env["PATH"] = f"{venv_bin}{os.pathsep}{env.get('PATH', '')}"
        env["NO_COLOR"] = "1"
        return env

    async def create_session(self, title: Optional[str] = None) -> Dict[str, Any]:
        session = self._create_session_sync(title=title)
        payload = session.to_dict()
        await self._bus.publish(
            {
                "type": "agent.session_created",
                "session": payload,
                "activeSessionId": session.id,
            }
        )
        return payload

    async def delete_session(self, session_id: str) -> None:
        if session_id not in self._sessions:
            raise KeyError(f"Chat session not found: {session_id}")
        await self.stop(session_id)
        del self._sessions[session_id]
        if not self._sessions:
            self._create_session_sync()
        elif self._active_session_id == session_id:
            self._active_session_id = next(iter(self._sessions.keys()))
        await self._bus.publish(
            {
                "type": "agent.sessions_sync",
                "activeSessionId": self._active_session_id,
                "sessions": [s.to_dict() for s in self._sessions.values()],
            }
        )

    async def _append_terminal(self, session: ChatSession, stream: str, text: str) -> None:
        entry = {
            "id": uuid.uuid4().hex[:10],
            "ts": time.time(),
            "stream": stream,
            "text": text,
        }
        session.terminal_lines.append(entry)
        if len(session.terminal_lines) > 2000:
            session.terminal_lines = session.terminal_lines[-1500:]
        await self._bus.publish(
            {
                "type": "agent.terminal",
                "sessionId": session.id,
                "entry": entry,
            }
        )

    async def send_prompt(
        self,
        prompt: str,
        session_id: Optional[str] = None,
        approval_mode: str = "auto_edit",
        model: Optional[str] = None,
    ) -> Dict[str, Any]:
        cleaned = prompt.strip()
        if not cleaned:
            raise ValueError("Prompt must not be empty.")

        session = self.get_session(session_id)
        self._active_session_id = session.id

        if session.running:
            raise RuntimeError(
                "This chat session is already running a turn. Stop it or switch to another session."
            )

        binary = self._gemini_bin()
        if binary is None:
            raise RuntimeError("`gemini` CLI was not found on PATH.")

        valid_modes = {"default", "auto_edit", "yolo", "plan"}
        session.approval_mode = approval_mode if approval_mode in valid_modes else "auto_edit"
        session.model = model or session.model

        # Auto-title new session from first user prompt
        if not session.messages and session.title.startswith("Session "):
            snippet = cleaned.splitlines()[0].strip()
            session.title = snippet[:36] + ("…" if len(snippet) > 36 else "")

        user_msg = {
            "id": uuid.uuid4().hex[:10],
            "role": "user",
            "content": cleaned,
            "ts": time.time(),
        }
        assistant_msg = {
            "id": uuid.uuid4().hex[:10],
            "role": "assistant",
            "content": "",
            "tools": [],
            "status": "streaming",
            "ts": time.time(),
        }

        session.messages.append(user_msg)
        session.messages.append(assistant_msg)
        session.running = True
        session.updated_at = time.time()

        await self._bus.publish(
            {
                "type": "agent.message_added",
                "sessionId": session.id,
                "title": session.title,
                "message": user_msg,
            }
        )
        await self._bus.publish(
            {
                "type": "agent.message_added",
                "sessionId": session.id,
                "title": session.title,
                "message": assistant_msg,
            }
        )
        await self._bus.publish(
            {
                "type": "agent.status",
                "sessionId": session.id,
                "running": True,
                "geminiSessionId": session.gemini_session_id,
            }
        )

        session.task = asyncio.create_task(self._run_turn(session, binary, cleaned, assistant_msg))
        return {
            "sessionId": session.id,
            "messageId": assistant_msg["id"],
            "status": "started",
        }

    async def _run_turn(
        self,
        session: ChatSession,
        binary: str,
        prompt: str,
        assistant_msg: Dict[str, Any],
    ) -> None:
        cmd: List[str] = [
            binary,
            "-p",
            prompt,
            "-o",
            "stream-json",
            "--approval-mode",
            session.approval_mode,
        ]
        if session.gemini_session_id:
            cmd.extend(["--resume", session.gemini_session_id])
        if session.model:
            cmd.extend(["-m", session.model])

        printable_cmd = " ".join(f'"{part}"' if " " in part else part for part in cmd)
        await self._append_terminal(session, "cmd", f"$ {printable_cmd}  (cwd={self._store.root})")

        try:
            session.process = await asyncio.create_subprocess_exec(
                *cmd,
                cwd=str(self._store.root),
                env=self._build_env(),
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
            )

            assert session.process.stdout is not None
            assert session.process.stderr is not None

            await asyncio.gather(
                self._read_stdout(session, session.process.stdout, assistant_msg),
                self._read_stderr(session, session.process.stderr),
            )
            exit_code = await session.process.wait()
            await self._append_terminal(session, "system", f"[process exited with code {exit_code}]")

            if assistant_msg["status"] == "streaming":
                assistant_msg["status"] = "done" if exit_code == 0 else "error"
                if exit_code != 0 and not assistant_msg["content"]:
                    assistant_msg["content"] = (
                        f"Gemini CLI exited with code {exit_code}. "
                        "Switch to the Terminal view to inspect output."
                    )
        except asyncio.CancelledError:
            assistant_msg["status"] = "stopped"
            await self._append_terminal(session, "system", "[turn stopped by user]")
            raise
        except Exception as exc:  # pragma: no cover - defensive runtime path
            assistant_msg["status"] = "error"
            assistant_msg["content"] = f"{assistant_msg['content']}\n\nError: {exc}".strip()
            await self._append_terminal(session, "stderr", f"[error] {exc}")
        finally:
            session.process = None
            session.running = False
            session.updated_at = time.time()
            await self._bus.publish(
                {
                    "type": "agent.message_updated",
                    "sessionId": session.id,
                    "message": assistant_msg,
                }
            )
            await self._bus.publish(
                {
                    "type": "agent.status",
                    "sessionId": session.id,
                    "running": False,
                    "geminiSessionId": session.gemini_session_id,
                    "updatedAt": session.updated_at,
                }
            )

    async def _read_stdout(
        self,
        session: ChatSession,
        stream: asyncio.StreamReader,
        assistant_msg: Dict[str, Any],
    ) -> None:
        while True:
            raw_line = await stream.readline()
            if not raw_line:
                break
            line = raw_line.decode("utf-8", errors="replace").rstrip("\r\n")
            if not line:
                continue
            await self._append_terminal(session, "stdout", line)

            parsed = self._try_parse_json(line)
            if parsed is None:
                assistant_msg["content"] += ("\n" if assistant_msg["content"] else "") + line
                await self._bus.publish(
                    {
                        "type": "agent.delta",
                        "sessionId": session.id,
                        "messageId": assistant_msg["id"],
                        "content": assistant_msg["content"],
                    }
                )
                continue

            await self._handle_stream_event(session, parsed, assistant_msg)

    async def _read_stderr(
        self,
        session: ChatSession,
        stream: asyncio.StreamReader,
    ) -> None:
        while True:
            raw_line = await stream.readline()
            if not raw_line:
                break
            line = raw_line.decode("utf-8", errors="replace").rstrip("\r\n")
            if line:
                await self._append_terminal(session, "stderr", line)

    @staticmethod
    def _try_parse_json(line: str) -> Optional[Dict[str, Any]]:
        stripped = line.strip()
        if not stripped.startswith("{"):
            return None
        try:
            obj = json.loads(stripped)
            return obj if isinstance(obj, dict) else None
        except json.JSONDecodeError:
            return None

    async def _handle_stream_event(
        self,
        session: ChatSession,
        event: Dict[str, Any],
        assistant_msg: Dict[str, Any],
    ) -> None:
        event_type = event.get("type")

        if event_type == "init":
            gemini_sid = event.get("session_id") or event.get("sessionId")
            if isinstance(gemini_sid, str) and gemini_sid:
                session.gemini_session_id = gemini_sid
                await self._bus.publish(
                    {
                        "type": "agent.status",
                        "sessionId": session.id,
                        "running": session.running,
                        "geminiSessionId": session.gemini_session_id,
                    }
                )
            return

        if event_type == "message":
            role = event.get("role")
            if role == "user":
                return
            chunk = event.get("content", "")
            if isinstance(chunk, str) and chunk:
                if event.get("delta"):
                    assistant_msg["content"] += chunk
                else:
                    assistant_msg["content"] = (
                        f"{assistant_msg['content']}{chunk}"
                        if assistant_msg["content"]
                        else chunk
                    )
                await self._bus.publish(
                    {
                        "type": "agent.delta",
                        "sessionId": session.id,
                        "messageId": assistant_msg["id"],
                        "content": assistant_msg["content"],
                    }
                )
            return

        if event_type == "tool_use":
            tool_entry = {
                "id": str(event.get("tool_id") or uuid.uuid4().hex[:8]),
                "name": str(event.get("tool_name") or event.get("name") or "tool"),
                "parameters": event.get("parameters") or event.get("args") or {},
                "status": "running",
                "output": None,
            }
            assistant_msg["tools"].append(tool_entry)
            await self._bus.publish(
                {
                    "type": "agent.message_updated",
                    "sessionId": session.id,
                    "message": assistant_msg,
                }
            )
            return

        if event_type == "tool_result":
            tool_id = str(event.get("tool_id") or "")
            status = str(event.get("status") or "success")
            output = event.get("output")
            for item in reversed(assistant_msg["tools"]):
                if item["id"] == tool_id or not tool_id:
                    item["status"] = status
                    if output is not None:
                        item["output"] = str(output)[:1200]
                    break
            await self._bus.publish(
                {
                    "type": "agent.message_updated",
                    "sessionId": session.id,
                    "message": assistant_msg,
                }
            )
            return

        if event_type == "error":
            err_msg = str(event.get("message") or "Unknown agent error")
            assistant_msg["status"] = "error"
            assistant_msg["content"] = f"{assistant_msg['content']}\n\n[Error] {err_msg}".strip()
            await self._bus.publish(
                {
                    "type": "agent.message_updated",
                    "sessionId": session.id,
                    "message": assistant_msg,
                }
            )
            return

        if event_type == "result":
            res_status = event.get("status")
            if res_status == "error":
                assistant_msg["status"] = "error"
            elif assistant_msg["status"] == "streaming":
                assistant_msg["status"] = "done"
            await self._bus.publish(
                {
                    "type": "agent.message_updated",
                    "sessionId": session.id,
                    "message": assistant_msg,
                }
            )

    async def _stop_session(self, session: ChatSession) -> None:
        if session.process is not None and session.process.returncode is None:
            try:
                session.process.terminate()
                try:
                    await asyncio.wait_for(session.process.wait(), timeout=2.0)
                except asyncio.TimeoutError:
                    session.process.kill()
            except ProcessLookupError:
                pass
        if session.task is not None and not session.task.done():
            session.task.cancel()
            try:
                await session.task
            except asyncio.CancelledError:
                pass
        session.running = False
        await self._bus.publish(
            {
                "type": "agent.status",
                "sessionId": session.id,
                "running": False,
                "geminiSessionId": session.gemini_session_id,
            }
        )

    async def stop(self, session_id: Optional[str] = None) -> None:
        if session_id is None:
            for session in list(self._sessions.values()):
                await self._stop_session(session)
        else:
            session = self.get_session(session_id)
            await self._stop_session(session)

    async def reset(self, session_id: Optional[str] = None) -> None:
        session = self.get_session(session_id)
        await self._stop_session(session)
        session.gemini_session_id = None
        session.messages = []
        session.terminal_lines = []
        await self._bus.publish({"type": "agent.reset", "sessionId": session.id})

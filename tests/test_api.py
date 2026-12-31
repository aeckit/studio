from __future__ import annotations

import asyncio
import json
from pathlib import Path

from fastapi.testclient import TestClient

from aeckit_studio.app import create_app


def test_api_end_to_end(tmp_path: Path) -> None:
    (tmp_path / "hello.txt").write_text("world", encoding="utf-8")
    (tmp_path / "box.svg").write_text(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"></svg>',
        encoding="utf-8",
    )

    # Seed a workspace plugin
    pdir = tmp_path / ".studio-plugins" / "echo"
    pdir.mkdir(parents=True)
    (pdir / "aeckit-plugin.json").write_text(
        json.dumps(
            {
                "id": "echo",
                "name": "Echo Plugin",
                "entry": "index.js",
                "actions": "actions.py",
                "fileMatchers": ["*.echo.json"],
            }
        ),
        encoding="utf-8",
    )
    (pdir / "index.js").write_text("export function mount() {}\n", encoding="utf-8")
    (pdir / "actions.py").write_text(
        "ACTIONS = {'ping': lambda payload: {'pong': payload.get('v', 1)}}\n",
        encoding="utf-8",
    )

    app = create_app(
        workspace_path=tmp_path,
        user_plugins_dir=tmp_path / "no-user-plugins",
        enable_watcher=False,
    )

    with TestClient(app) as client:
        # Workspace metadata
        ws = client.get("/api/workspace").json()
        assert ws["name"] == tmp_path.name

        # Tree & file CRUD
        tree = client.get("/api/tree").json()["tree"]
        names = [n["name"] for n in tree]
        assert "hello.txt" in names
        assert "box.svg" in names

        file_resp = client.get("/api/file", params={"path": "hello.txt"}).json()
        assert file_resp["content"] == "world"

        save_resp = client.put(
            "/api/file",
            json={"path": "hello.txt", "content": "updated", "expectedMtime": file_resp["mtime"]},
        )
        assert save_resp.status_code == 200
        assert client.get("/api/file", params={"path": "hello.txt"}).json()["content"] == "updated"

        # Plugins API
        plist = client.get("/api/plugins").json()["plugins"]
        assert len(plist) == 1 and plist[0]["enabled"] is False

        # Blocked before enabling
        blocked = client.post("/api/plugins/echo/actions/ping", json={"payload": {"v": 7}})
        assert blocked.status_code == 403

        # Enable & execute Python action
        en = client.put("/api/plugins/echo/enabled", json={"enabled": True})
        assert en.status_code == 200

        act = client.post("/api/plugins/echo/actions/ping", json={"payload": {"v": 42}})
        assert act.status_code == 200
        assert act.json() == {"ok": True, "result": {"pong": 42}}

        # Asset serving
        asset = client.get("/api/plugins/echo/assets/index.js")
        assert asset.status_code == 200
        assert "mount" in asset.text

        # Agent status, multi-session CRUD & stream-json parsing
        agent_resp = client.get("/api/agent/status")
        assert agent_resp.status_code == 200
        agent_data = agent_resp.json()
        assert agent_data["backend"] == "gemini-cli"
        assert len(agent_data["sessions"]) == 1
        first_sid = agent_data["activeSessionId"]

        # Create a second independent chat session
        second = client.post("/api/agent/sessions", json={"title": "Lateral Check"}).json()
        assert second["title"] == "Lateral Check"
        assert second["id"] != first_sid

        after_create = client.get("/api/agent/status").json()
        assert len(after_create["sessions"]) == 2

        # Exercise Gemini stream-json event handling on second session only
        agent = app.state.agent
        s1 = agent.get_session(first_sid)
        s2 = agent.get_session(second["id"])
        msg = {"id": "m1", "role": "assistant", "content": "", "tools": [], "status": "streaming"}
        asyncio.run(agent._handle_stream_event(s2, {"type": "init", "session_id": "sess-123"}, msg))
        asyncio.run(
            agent._handle_stream_event(
                s2,
                {"type": "message", "role": "assistant", "content": "Hello ", "delta": True},
                msg,
            )
        )
        asyncio.run(
            agent._handle_stream_event(
                s2,
                {"type": "tool_use", "tool_id": "t1", "tool_name": "read_file", "parameters": {"path": "hello.txt"}},
                msg,
            )
        )
        asyncio.run(
            agent._handle_stream_event(
                s2,
                {"type": "tool_result", "tool_id": "t1", "status": "success", "output": "updated"},
                msg,
            )
        )
        asyncio.run(agent._handle_stream_event(s2, {"type": "result", "status": "success"}, msg))
        assert s2.gemini_session_id == "sess-123"
        assert s1.gemini_session_id is None
        assert msg["content"] == "Hello "
        assert msg["tools"][0]["status"] == "success"
        assert msg["status"] == "done"

        # Delete second session -> back to 1
        del_resp = client.delete(f"/api/agent/sessions/{second['id']}")
        assert del_resp.status_code == 200
        assert len(del_resp.json()["sessions"]) == 1

        # WebSocket handshake
        with client.websocket_connect("/ws") as websocket:
            hello = websocket.receive_json()
            assert hello["type"] == "connected"
            assert hello["workspace"] == tmp_path.name

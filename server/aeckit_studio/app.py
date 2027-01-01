"""FastAPI application factory for aeckit-studio."""

from __future__ import annotations

import asyncio
import mimetypes
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, Dict, List, Optional

from fastapi import FastAPI, HTTPException, Query, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from .agent import GeminiCliBackend
from .events import EventBus
from .plugin_installer import PluginInstallError, install_plugin, remove_plugin
from .plugins import PluginManager
from .store import ConflictError, LocalFsWorkspaceStore, WorkspacePathError
from .watcher import WorkspaceWatcher


class WriteFileRequest(BaseModel):
    path: str
    content: str
    expectedMtime: Optional[float] = None


class CreateEntryRequest(BaseModel):
    path: str
    kind: str = "file"
    content: str = ""


class RenameEntryRequest(BaseModel):
    oldPath: str
    newPath: str


class AgentPromptRequest(BaseModel):
    prompt: str
    sessionId: Optional[str] = None
    approvalMode: str = "auto_edit"
    model: Optional[str] = None


class AgentSessionCreateRequest(BaseModel):
    title: Optional[str] = None


class AgentSessionRefRequest(BaseModel):
    sessionId: Optional[str] = None


class PluginToggleRequest(BaseModel):
    enabled: bool


class PluginSettingsRequest(BaseModel):
    settings: Dict[str, Any] = Field(default_factory=dict)


class PluginActionRequest(BaseModel):
    payload: Dict[str, Any] = Field(default_factory=dict)


class PluginInstallRequest(BaseModel):
    source: str
    symlink: bool = False
    force: bool = True
    enable: bool = True


def create_app(
    workspace_path: Path,
    extra_plugin_dirs: Optional[List[Path]] = None,
    user_plugins_dir: Optional[Path] = None,
    enable_watcher: bool = True,
) -> FastAPI:
    store = LocalFsWorkspaceStore(workspace_path)
    bus = EventBus()
    watcher = WorkspaceWatcher(store=store, bus=bus)
    agent = GeminiCliBackend(store=store, bus=bus)
    plugins = PluginManager(
        store=store,
        extra_search_dirs=extra_plugin_dirs,
        user_plugins_dir=user_plugins_dir,
    )

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        if enable_watcher:
            watcher.start()
        try:
            yield
        finally:
            await agent.stop()
            await watcher.stop()

    app = FastAPI(title="aeckit/studio", version="0.1.0", lifespan=lifespan)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_methods=["*"],
        allow_headers=["*"],
    )

    # Expose internals on app.state for tests & extensibility
    app.state.store = store
    app.state.bus = bus
    app.state.agent = agent
    app.state.plugins = plugins

    # ---------------- Workspace & Files API ----------------

    @app.get("/api/workspace")
    async def get_workspace() -> Dict[str, Any]:
        venv_bin = store.detect_venv_bin()
        return {
            "name": store.name,
            "root": str(store.root),
            "project": store.active_project(),
            "git": store.git_info(),
            "venv": str(venv_bin.parent) if venv_bin else None,
        }

    @app.get("/api/tree")
    async def get_tree(include_hidden: bool = Query(default=False)) -> Dict[str, Any]:
        return {
            "tree": store.list_tree(include_hidden=include_hidden),
            "git": store.git_info(),
        }

    @app.get("/api/files")
    async def list_files(include_hidden: bool = Query(default=False)) -> Dict[str, Any]:
        return {"files": store.list_files(include_hidden=include_hidden)}

    @app.get("/api/file")
    async def read_file(path: str = Query(...)) -> Dict[str, Any]:
        try:
            return store.read_file(path)
        except WorkspacePathError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except FileNotFoundError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

    @app.put("/api/file")
    async def write_file(req: WriteFileRequest) -> Dict[str, Any]:
        try:
            result = store.write_file(
                req.path,
                req.content,
                expected_mtime=req.expectedMtime,
            )
            await bus.publish(
                {
                    "type": "workspace.files_changed",
                    "changes": [{"path": result["path"], "change": "modified"}],
                    "origin": "api",
                }
            )
            return result
        except WorkspacePathError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except ConflictError as exc:
            raise HTTPException(
                status_code=409,
                detail={"message": "File modified externally", "currentMtime": exc.current_mtime},
            ) from exc
        except IsADirectoryError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @app.post("/api/entry")
    async def create_entry(req: CreateEntryRequest) -> Dict[str, Any]:
        try:
            result = store.create_entry(req.path, kind=req.kind, content=req.content)
            await bus.publish(
                {
                    "type": "workspace.files_changed",
                    "changes": [{"path": result["path"], "change": "created"}],
                    "origin": "api",
                }
            )
            return result
        except WorkspacePathError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except FileExistsError as exc:
            raise HTTPException(status_code=409, detail=str(exc)) from exc

    @app.post("/api/rename")
    async def rename_entry(req: RenameEntryRequest) -> Dict[str, Any]:
        try:
            result = store.rename_entry(req.oldPath, req.newPath)
            await bus.publish(
                {
                    "type": "workspace.files_changed",
                    "changes": [
                        {"path": req.oldPath, "change": "deleted"},
                        {"path": result["newPath"], "change": "created"},
                    ],
                    "origin": "api",
                }
            )
            return result
        except WorkspacePathError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except FileNotFoundError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        except FileExistsError as exc:
            raise HTTPException(status_code=409, detail=str(exc)) from exc

    @app.delete("/api/entry")
    async def delete_entry(path: str = Query(...)) -> Dict[str, Any]:
        try:
            store.delete_entry(path)
            await bus.publish(
                {
                    "type": "workspace.files_changed",
                    "changes": [{"path": path, "change": "deleted"}],
                    "origin": "api",
                }
            )
            return {"deleted": path}
        except WorkspacePathError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except FileNotFoundError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

    # ---------------- Agent API ----------------

    @app.get("/api/agent/status")
    async def agent_status() -> Dict[str, Any]:
        return agent.status()

    @app.post("/api/agent/sessions")
    async def agent_create_session(
        req: Optional[AgentSessionCreateRequest] = None,
    ) -> Dict[str, Any]:
        title = req.title if req else None
        return await agent.create_session(title=title)

    @app.delete("/api/agent/sessions/{session_id}")
    async def agent_delete_session(session_id: str) -> Dict[str, Any]:
        try:
            await agent.delete_session(session_id)
            return agent.status()
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

    @app.post("/api/agent/prompt")
    async def agent_prompt(req: AgentPromptRequest) -> Dict[str, Any]:
        try:
            return await agent.send_prompt(
                prompt=req.prompt,
                session_id=req.sessionId,
                approval_mode=req.approvalMode,
                model=req.model,
            )
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except RuntimeError as exc:
            raise HTTPException(status_code=409, detail=str(exc)) from exc

    @app.post("/api/agent/stop")
    async def agent_stop(req: Optional[AgentSessionRefRequest] = None) -> Dict[str, Any]:
        try:
            await agent.stop(session_id=req.sessionId if req else None)
            return {"status": "stopped"}
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

    @app.post("/api/agent/reset")
    async def agent_reset(req: Optional[AgentSessionRefRequest] = None) -> Dict[str, Any]:
        try:
            await agent.reset(session_id=req.sessionId if req else None)
            return {"status": "reset"}
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

    # ---------------- Plugins API ----------------

    @app.get("/api/plugins")
    async def list_plugins() -> Dict[str, Any]:
        return {
            "plugins": plugins.list_plugins(),
            "configFile": ".aeckit-studio.json",
            "userPluginsDir": str(plugins.user_plugins_dir),
        }

    @app.post("/api/plugins/install")
    async def install_user_plugin(req: PluginInstallRequest) -> Dict[str, Any]:
        try:
            installed = await asyncio.to_thread(
                install_plugin,
                req.source,
                plugins.user_plugins_dir,
                symlink=req.symlink,
                force=req.force,
            )
            if req.enable:
                plugins.set_plugin_enabled(installed["id"], True)
            await bus.publish(
                {
                    "type": "plugins.updated",
                    "pluginId": installed["id"],
                    "action": "installed",
                }
            )
            return {
                "installed": installed,
                "plugins": plugins.list_plugins(),
            }
        except (PluginInstallError, KeyError) as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @app.delete("/api/plugins/{plugin_id}")
    async def uninstall_user_plugin(plugin_id: str) -> Dict[str, Any]:
        discovered = plugins.discover_map().get(plugin_id)
        if discovered is not None and discovered.source != "user":
            raise HTTPException(
                status_code=400,
                detail=(
                    f"Plugin '{plugin_id}' comes from '{discovered.source}' "
                    f"and cannot be removed from '{plugins.user_plugins_dir}'."
                ),
            )
        try:
            removed = remove_plugin(plugin_id, dest_dir=plugins.user_plugins_dir)
            cfg = plugins.read_config()
            enabled_list = list(cfg.get("enabledPlugins", []))
            if plugin_id in enabled_list:
                enabled_list.remove(plugin_id)
                cfg["enabledPlugins"] = enabled_list
                plugins.write_config(cfg)
            await bus.publish(
                {
                    "type": "plugins.updated",
                    "pluginId": plugin_id,
                    "action": "removed",
                }
            )
            return {
                "removed": removed,
                "plugins": plugins.list_plugins(),
            }
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        except PluginInstallError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @app.put("/api/plugins/{plugin_id}/enabled")
    async def toggle_plugin(plugin_id: str, req: PluginToggleRequest) -> Dict[str, Any]:
        try:
            cfg = plugins.set_plugin_enabled(plugin_id, req.enabled)
            await bus.publish(
                {
                    "type": "plugins.updated",
                    "pluginId": plugin_id,
                    "enabled": req.enabled,
                }
            )
            return {"config": cfg, "plugins": plugins.list_plugins()}
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

    @app.put("/api/plugins/{plugin_id}/settings")
    async def update_plugin_settings(plugin_id: str, req: PluginSettingsRequest) -> Dict[str, Any]:
        try:
            resolved = plugins.set_plugin_settings(plugin_id, req.settings)
            await bus.publish(
                {
                    "type": "plugins.updated",
                    "pluginId": plugin_id,
                    "settings": resolved,
                }
            )
            return {"settings": resolved, "plugins": plugins.list_plugins()}
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

    @app.get("/api/plugins/{plugin_id}/assets/{asset_path:path}")
    async def get_plugin_asset(plugin_id: str, asset_path: str) -> FileResponse:
        try:
            resolved = plugins.resolve_asset(plugin_id, asset_path)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except FileNotFoundError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

        media_type, _ = mimetypes.guess_type(str(resolved))
        if resolved.suffix.lower() in {".js", ".mjs"}:
            media_type = "application/javascript"
        return FileResponse(resolved, media_type=media_type)

    @app.post("/api/plugins/{plugin_id}/actions/{action_name}")
    async def call_plugin_action(
        plugin_id: str,
        action_name: str,
        req: PluginActionRequest,
    ) -> JSONResponse:
        try:
            result = await plugins.call_action(plugin_id, action_name, req.payload)
            return JSONResponse({"ok": True, "result": result})
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        except PermissionError as exc:
            raise HTTPException(status_code=403, detail=str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    # ---------------- WebSocket Event Stream ----------------

    @app.websocket("/ws")
    async def websocket_endpoint(ws: WebSocket) -> None:
        await ws.accept()
        await ws.send_json({"type": "connected", "workspace": store.name})

        async def sender() -> None:
            async for event in bus.subscribe():
                await ws.send_json(event)

        sender_task = asyncio.create_task(sender())
        try:
            while True:
                # Keep socket alive and ignore client pings
                await ws.receive_text()
        except WebSocketDisconnect:
            pass
        finally:
            sender_task.cancel()
            try:
                await sender_task
            except asyncio.CancelledError:
                pass

    # ---------------- Static Frontend (Built SPA) ----------------

    static_dir = Path(__file__).parent / "static"
    if static_dir.is_dir():
        assets_dir = static_dir / "assets"
        if assets_dir.is_dir():
            app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

        @app.get("/{full_path:path}", include_in_schema=False)
        async def serve_spa(full_path: str) -> FileResponse:
            if full_path.startswith("api/") or full_path == "ws":
                raise HTTPException(status_code=404, detail="Not found")
            candidate = (static_dir / full_path).resolve()
            try:
                candidate.relative_to(static_dir.resolve())
                if candidate.is_file():
                    return FileResponse(candidate)
            except ValueError:
                pass
            return FileResponse(static_dir / "index.html")

    return app

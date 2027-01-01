"""Plugin discovery, workspace enablement (.aeckit-studio.json), and typed Python actions."""

from __future__ import annotations

import asyncio
import importlib.metadata
import importlib.util
import inspect
import json
import os
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable, Dict, List, Literal, Optional

from pydantic import BaseModel, Field

from .store import LocalFsWorkspaceStore

STUDIO_CONFIG_FILENAME = ".aeckit-studio.json"
MANIFEST_FILENAME = "aeckit-plugin.json"


class PluginViewSpec(BaseModel):
    id: str
    title: str
    description: Optional[str] = None


class PluginFieldSpec(BaseModel):
    name: str
    label: str
    type: Literal["text", "number", "select", "boolean"] = "text"
    default: Any = None
    placeholder: Optional[str] = None
    options: List[str] = Field(default_factory=list)
    required: bool = False


class PluginCommandSpec(BaseModel):
    id: str
    label: str
    action: str
    description: Optional[str] = None
    style: Literal["default", "primary", "danger"] = "default"
    fields: List[PluginFieldSpec] = Field(default_factory=list)


class PluginSectionSpec(BaseModel):
    title: str
    commands: List[PluginCommandSpec] = Field(default_factory=list)


class PluginLeftPanelSpec(BaseModel):
    id: str
    title: str
    icon: str = "plugins"
    kind: Literal["declarative", "custom"] = "declarative"
    sections: List[PluginSectionSpec] = Field(default_factory=list)


class PluginManifest(BaseModel):
    id: str
    name: str
    version: str = "0.1.0"
    description: str = ""
    entry: Optional[str] = None
    fileMatchers: List[str] = Field(default_factory=list)
    jsonTypeMatchers: List[str] = Field(default_factory=list)
    views: List[PluginViewSpec] = Field(default_factory=list)
    leftPanels: List[PluginLeftPanelSpec] = Field(default_factory=list)
    settings: List[PluginFieldSpec] = Field(default_factory=list)
    skills: List[str] = Field(default_factory=list)
    actions: Optional[str] = None


@dataclass
class DiscoveredPlugin:
    manifest: PluginManifest
    root: Path
    source: str  # "workspace" | "user" | "extra"


@dataclass
class PluginActionContext:
    workspace_root: Path
    store: LocalFsWorkspaceStore
    plugin_root: Path
    venv_bin: Optional[Path]

    def build_env(self, extra_env: Optional[Dict[str, str]] = None) -> Dict[str, str]:
        env = os.environ.copy()
        if self.venv_bin is not None:
            env["VIRTUAL_ENV"] = str(self.venv_bin.parent)
            env["PATH"] = f"{self.venv_bin}{os.pathsep}{env.get('PATH', '')}"
        env["NO_COLOR"] = "1"
        if extra_env:
            env.update(extra_env)
        return env

    async def run_cli(
        self,
        args: List[str],
        timeout: float = 60.0,
        extra_env: Optional[Dict[str, str]] = None,
    ) -> Dict[str, Any]:
        """Run a workspace CLI command safely without shell interpolation."""
        if not args:
            raise ValueError("Command args must not be empty.")
        proc = await asyncio.create_subprocess_exec(
            *args,
            cwd=str(self.workspace_root),
            env=self.build_env(extra_env),
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
        try:
            stdout_b, stderr_b = await asyncio.wait_for(proc.communicate(), timeout=timeout)
        except asyncio.TimeoutError:
            proc.kill()
            await proc.wait()
            return {
                "command": args,
                "returncode": -1,
                "stdout": "",
                "stderr": f"Command timed out after {timeout}s",
            }
        return {
            "command": args,
            "returncode": proc.returncode,
            "stdout": stdout_b.decode("utf-8", errors="replace"),
            "stderr": stderr_b.decode("utf-8", errors="replace"),
        }


class PluginManager:
    """Discovers plugins, manages `.aeckit-studio.json`, serves assets, and runs Python actions."""

    def __init__(
        self,
        store: LocalFsWorkspaceStore,
        extra_search_dirs: Optional[List[Path]] = None,
        user_plugins_dir: Optional[Path] = None,
    ) -> None:
        self._store = store
        self._extra_search_dirs = [Path(p).expanduser().resolve() for p in (extra_search_dirs or [])]
        self._user_plugins_dir = (
            Path(user_plugins_dir).expanduser().resolve()
            if user_plugins_dir is not None
            else (Path.home() / ".aeckit" / "plugins")
        )
        self._action_module_cache: Dict[str, Any] = {}

    @property
    def user_plugins_dir(self) -> Path:
        return self._user_plugins_dir

    @property
    def config_path(self) -> Path:
        return self._store.root / STUDIO_CONFIG_FILENAME

    def read_config(self) -> Dict[str, Any]:
        if not self.config_path.exists():
            return {"enabledPlugins": [], "pluginSettings": {}}
        try:
            raw = json.loads(self.config_path.read_text(encoding="utf-8"))
            if not isinstance(raw, dict):
                return {"enabledPlugins": [], "pluginSettings": {}}
            enabled = raw.get("enabledPlugins", [])
            if not isinstance(enabled, list):
                enabled = []
            plugin_settings = raw.get("pluginSettings", {})
            if not isinstance(plugin_settings, dict):
                plugin_settings = {}
            return {
                **raw,
                "enabledPlugins": [str(item) for item in enabled],
                "pluginSettings": plugin_settings,
            }
        except (OSError, json.JSONDecodeError):
            return {"enabledPlugins": [], "pluginSettings": {}}

    def write_config(self, config: Dict[str, Any]) -> Dict[str, Any]:
        self.config_path.write_text(
            json.dumps(config, indent=2) + "\n",
            encoding="utf-8",
        )
        return config

    def resolve_plugin_settings(self, plugin: DiscoveredPlugin, cfg: Dict[str, Any]) -> Dict[str, Any]:
        resolved: Dict[str, Any] = {}
        for field in plugin.manifest.settings:
            resolved[field.name] = field.default
        overrides = cfg.get("pluginSettings", {}).get(plugin.manifest.id, {})
        if isinstance(overrides, dict):
            resolved.update(overrides)
        return resolved

    def set_plugin_settings(self, plugin_id: str, settings: Dict[str, Any]) -> Dict[str, Any]:
        discovered = self.discover_map()
        plugin = discovered.get(plugin_id)
        if plugin is None:
            raise KeyError(f"Plugin not found: {plugin_id}")
        cfg = self.read_config()
        all_settings = dict(cfg.get("pluginSettings", {}))
        current = dict(all_settings.get(plugin_id, {})) if isinstance(all_settings.get(plugin_id), dict) else {}
        current.update(settings)
        all_settings[plugin_id] = current
        cfg["pluginSettings"] = all_settings
        self.write_config(cfg)
        return self.resolve_plugin_settings(plugin, cfg)

    def set_plugin_enabled(self, plugin_id: str, enabled: bool) -> Dict[str, Any]:
        discovered = self.discover_map()
        if plugin_id not in discovered:
            raise KeyError(f"Plugin not found: {plugin_id}")
        cfg = self.read_config()
        current: List[str] = list(cfg.get("enabledPlugins", []))
        if enabled and plugin_id not in current:
            current.append(plugin_id)
        elif not enabled and plugin_id in current:
            current.remove(plugin_id)
        cfg["enabledPlugins"] = current
        return self.write_config(cfg)

    def _search_roots(self) -> List[tuple[str, Path]]:
        roots: List[tuple[str, Path]] = [
            ("workspace", self._store.root / ".studio-plugins"),
            ("workspace", self._store.root / "plugins"),
            ("user", self._user_plugins_dir),
        ]
        for extra in self._extra_search_dirs:
            roots.append(("extra", extra))
        return roots

    def _discover_entry_point_plugins(self) -> List[Path]:
        roots: List[Path] = []
        try:
            eps = importlib.metadata.entry_points(group="aeckit_studio.plugins")
        except Exception:
            return roots
        for ep in eps:
            try:
                loaded = ep.load()
                val = loaded() if callable(loaded) else loaded
                candidate = Path(val).expanduser().resolve()
                if candidate.is_dir() and (candidate / MANIFEST_FILENAME).is_file():
                    roots.append(candidate)
            except Exception:
                continue
        return roots

    def discover_map(self) -> Dict[str, DiscoveredPlugin]:
        plugins: Dict[str, DiscoveredPlugin] = {}
        for source, base in self._search_roots():
            if not base.exists() or not base.is_dir():
                continue
            for child in sorted(base.iterdir(), key=lambda p: p.name.lower()):
                if not child.is_dir():
                    continue
                manifest_path = child / MANIFEST_FILENAME
                if not manifest_path.is_file():
                    continue
                try:
                    raw = json.loads(manifest_path.read_text(encoding="utf-8"))
                    manifest = PluginManifest.model_validate(raw)
                except Exception:
                    continue
                if manifest.id not in plugins:
                    plugins[manifest.id] = DiscoveredPlugin(
                        manifest=manifest,
                        root=child.resolve(),
                        source=source,
                    )
        for pkg_root in self._discover_entry_point_plugins():
            manifest_path = pkg_root / MANIFEST_FILENAME
            try:
                raw = json.loads(manifest_path.read_text(encoding="utf-8"))
                manifest = PluginManifest.model_validate(raw)
            except Exception:
                continue
            if manifest.id not in plugins:
                plugins[manifest.id] = DiscoveredPlugin(
                    manifest=manifest,
                    root=pkg_root,
                    source="package",
                )
        return plugins

    def list_plugins(self) -> List[Dict[str, Any]]:
        cfg = self.read_config()
        enabled_set = set(cfg.get("enabledPlugins", []))
        items: List[Dict[str, Any]] = []
        for plugin in self.discover_map().values():
            m = plugin.manifest
            entry_url = (
                f"/api/plugins/{m.id}/assets/{m.entry.lstrip('/')}"
                if m.entry
                else None
            )
            items.append(
                {
                    "id": m.id,
                    "name": m.name,
                    "version": m.version,
                    "description": m.description,
                    "entryUrl": entry_url,
                    "fileMatchers": m.fileMatchers,
                    "jsonTypeMatchers": m.jsonTypeMatchers,
                    "views": [v.model_dump() for v in m.views],
                    "leftPanels": [p.model_dump() for p in m.leftPanels],
                    "settingsSchema": [s.model_dump() for s in m.settings],
                    "settings": self.resolve_plugin_settings(plugin, cfg),
                    "skills": m.skills,
                    "hasActions": bool(m.actions),
                    "source": plugin.source,
                    "enabled": m.id in enabled_set,
                }
            )
        return items

    def resolve_asset(self, plugin_id: str, asset_path: str) -> Path:
        plugin = self.discover_map().get(plugin_id)
        if plugin is None:
            raise FileNotFoundError(f"Plugin not found: {plugin_id}")
        cleaned = (asset_path or "").strip().lstrip("/")
        if not cleaned:
            raise ValueError("Asset path must not be empty.")
        candidate = (plugin.root / cleaned).resolve()
        try:
            candidate.relative_to(plugin.root)
        except ValueError as exc:
            raise ValueError(f"Asset path escapes plugin directory: {asset_path}") from exc
        if not candidate.is_file():
            raise FileNotFoundError(f"Plugin asset not found: {asset_path}")
        return candidate

    def _load_actions_map(self, plugin: DiscoveredPlugin) -> Dict[str, Callable[..., Any]]:
        actions_rel = plugin.manifest.actions
        if not actions_rel:
            return {}
        actions_path = self.resolve_asset(plugin.manifest.id, actions_rel)
        cache_key = f"{plugin.manifest.id}:{actions_path}:{actions_path.stat().st_mtime}"
        module = self._action_module_cache.get(cache_key)
        if module is None:
            spec = importlib.util.spec_from_file_location(
                f"aeckit_studio_plugin_{plugin.manifest.id.replace('-', '_')}_actions",
                str(actions_path),
            )
            if spec is None or spec.loader is None:
                raise RuntimeError(f"Unable to load plugin actions module: {actions_path}")
            module = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(module)
            self._action_module_cache[cache_key] = module

        if hasattr(module, "get_actions") and callable(module.get_actions):
            mapping = module.get_actions()
            if isinstance(mapping, dict):
                return mapping
        if hasattr(module, "ACTIONS") and isinstance(module.ACTIONS, dict):
            return module.ACTIONS
        return {}

    async def call_action(
        self,
        plugin_id: str,
        action_name: str,
        payload: Dict[str, Any],
    ) -> Any:
        discovered = self.discover_map()
        plugin = discovered.get(plugin_id)
        if plugin is None:
            raise KeyError(f"Plugin not found: {plugin_id}")
        enabled_set = set(self.read_config().get("enabledPlugins", []))
        if plugin_id not in enabled_set:
            raise PermissionError(f"Plugin '{plugin_id}' is not enabled for this workspace.")

        actions = self._load_actions_map(plugin)
        fn = actions.get(action_name)
        if fn is None or not callable(fn):
            raise KeyError(f"Action '{action_name}' not registered by plugin '{plugin_id}'.")

        ctx = PluginActionContext(
            workspace_root=self._store.root,
            store=self._store,
            plugin_root=plugin.root,
            venv_bin=self._store.detect_venv_bin(),
        )

        sig = inspect.signature(fn)
        params = list(sig.parameters.values())
        if len(params) >= 2:
            result = fn(payload, ctx)
        elif len(params) == 1:
            result = fn(payload)
        else:
            result = fn()

        if inspect.isawaitable(result):
            return await result
        return result

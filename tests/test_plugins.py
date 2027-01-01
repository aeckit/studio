from __future__ import annotations

import asyncio
import json
from pathlib import Path

import pytest

from aeckit_studio.plugins import PluginManager
from aeckit_studio.store import LocalFsWorkspaceStore


def _create_sample_plugin(plugins_root: Path) -> Path:
    plugin_dir = plugins_root / "sample-calc"
    plugin_dir.mkdir(parents=True)
    (plugin_dir / "aeckit-plugin.json").write_text(
        json.dumps(
            {
                "id": "sample-calc",
                "name": "Sample Calc",
                "version": "0.1.0",
                "description": "Test plugin with Python action",
                "entry": "index.js",
                "fileMatchers": ["drawings/**/*.json"],
                "jsonTypeMatchers": ["CAD::*"],
                "settings": [
                    {
                        "name": "autoOpenInspector",
                        "label": "Auto-open inspector",
                        "type": "boolean",
                        "default": False,
                    }
                ],
                "views": [{"id": "summary", "title": "Summary"}],
                "skills": ["SKILL.md"],
                "actions": "actions.py",
            }
        ),
        encoding="utf-8",
    )
    (plugin_dir / "index.js").write_text(
        "export function mount(el) { el.textContent = 'mounted'; return () => {}; }\n",
        encoding="utf-8",
    )
    (plugin_dir / "actions.py").write_text(
        "def add(payload, ctx):\n"
        "    return {'sum': payload['a'] + payload['b'], 'workspace': ctx.workspace_root.name}\n\n"
        "ACTIONS = {'add': add}\n",
        encoding="utf-8",
    )
    return plugin_dir


def test_plugin_discovery_enablement_and_actions(tmp_path: Path) -> None:
    workspace = tmp_path / "ws"
    workspace.mkdir()
    # Ensure existing `.aeckit` file is untouched
    (workspace / ".aeckit").write_text('{"company": "nmne"}', encoding="utf-8")

    _create_sample_plugin(workspace / ".studio-plugins")

    store = LocalFsWorkspaceStore(workspace)
    mgr = PluginManager(store=store, user_plugins_dir=tmp_path / "empty-user-plugins")

    listed = mgr.list_plugins()
    assert len(listed) == 1
    assert listed[0]["id"] == "sample-calc"
    assert listed[0]["jsonTypeMatchers"] == ["CAD::*"]
    assert listed[0]["settings"] == {"autoOpenInspector": False}
    assert listed[0]["enabled"] is False

    # Update plugin settings -> persisted cleanly to .aeckit-studio.json
    updated_settings = mgr.set_plugin_settings("sample-calc", {"autoOpenInspector": True})
    assert updated_settings == {"autoOpenInspector": True}
    assert mgr.list_plugins()[0]["settings"] == {"autoOpenInspector": True}
    assert listed[0]["hasActions"] is True

    # Calling action while disabled must fail
    with pytest.raises(PermissionError):
        asyncio.run(mgr.call_action("sample-calc", "add", {"a": 2, "b": 3}))

    # Enable plugin -> writes `.aeckit-studio.json`, preserves `.aeckit`
    mgr.set_plugin_enabled("sample-calc", True)
    assert (workspace / ".aeckit-studio.json").exists()
    assert json.loads((workspace / ".aeckit").read_text(encoding="utf-8")) == {"company": "nmne"}

    result = asyncio.run(mgr.call_action("sample-calc", "add", {"a": 10, "b": 5}))
    assert result == {"sum": 15, "workspace": "ws"}

    # Asset resolution & path traversal check
    asset = mgr.resolve_asset("sample-calc", "index.js")
    assert asset.name == "index.js"
    with pytest.raises(ValueError):
        mgr.resolve_asset("sample-calc", "../outside.js")


def test_zero_js_declarative_cli_plugin(tmp_path: Path) -> None:
    workspace = tmp_path / "ws"
    workspace.mkdir()

    pdir = workspace / ".studio-plugins" / "cli-runner"
    pdir.mkdir(parents=True)
    (pdir / "aeckit-plugin.json").write_text(
        json.dumps(
            {
                "id": "cli-runner",
                "name": "CLI Runner",
                "version": "0.1.0",
                "description": "Zero-JS declarative CLI plugin",
                "actions": "actions.py",
                "leftPanels": [
                    {
                        "id": "commands",
                        "title": "CLI Commands",
                        "icon": "terminal",
                        "kind": "declarative",
                        "sections": [
                            {
                                "title": "Checks",
                                "commands": [
                                    {
                                        "id": "echo-cmd",
                                        "label": "Echo Message",
                                        "action": "echo_cli",
                                        "style": "primary",
                                        "fields": [
                                            {
                                                "name": "msg",
                                                "label": "Message",
                                                "type": "text",
                                                "default": "hello",
                                            }
                                        ],
                                    }
                                ],
                            }
                        ],
                    }
                ],
            }
        ),
        encoding="utf-8",
    )
    (pdir / "actions.py").write_text(
        "import sys\n\n"
        "async def echo_cli(payload, ctx):\n"
        "    msg = str(payload.get('msg', 'ok'))\n"
        "    return await ctx.run_cli([sys.executable, '-c', f'print({msg!r})'])\n\n"
        "ACTIONS = {'echo_cli': echo_cli}\n",
        encoding="utf-8",
    )

    store = LocalFsWorkspaceStore(workspace)
    mgr = PluginManager(store=store, user_plugins_dir=tmp_path / "empty-user")

    listed = mgr.list_plugins()
    assert len(listed) == 1
    assert listed[0]["entryUrl"] is None
    assert len(listed[0]["leftPanels"]) == 1
    assert listed[0]["leftPanels"][0]["kind"] == "declarative"

    mgr.set_plugin_enabled("cli-runner", True)
    res = asyncio.run(mgr.call_action("cli-runner", "echo_cli", {"msg": "tier1-ok"}))
    assert res["returncode"] == 0
    assert res["stdout"].strip() == "tier1-ok"

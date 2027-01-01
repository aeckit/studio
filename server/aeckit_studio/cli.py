"""CLI entry point for launching aeckit-studio and managing plugins."""

from __future__ import annotations

import argparse
import json
import sys
import threading
import time
import webbrowser
from pathlib import Path
from typing import List, Optional

import uvicorn

from .app import create_app
from .plugin_installer import (
    PluginInstallError,
    default_user_plugins_dir,
    install_plugin,
    list_installed_plugins,
    remove_plugin,
)
from .plugins import PluginManager
from .store import LocalFsWorkspaceStore


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="aeckit-studio",
        description=(
            "Launch the aeckit/studio local-first workbench for a workspace directory.\n\n"
            "Plugin management:\n"
            "  aeckit-studio plugin list [--json]\n"
            "  aeckit-studio plugin install <source> [--symlink] [--force] [--enable]\n"
            "  aeckit-studio plugin remove <plugin-id>"
        ),
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    parser.add_argument(
        "workspace",
        nargs="?",
        default=".",
        help="Path to the workspace directory (defaults to current working directory).",
    )
    parser.add_argument("--host", default="127.0.0.1", help="Bind host (default: 127.0.0.1).")
    parser.add_argument("--port", type=int, default=8765, help="Bind port (default: 8765).")
    parser.add_argument(
        "--plugin-dir",
        action="append",
        default=[],
        help="Additional directory to scan for aeckit plugins (repeatable).",
    )
    parser.add_argument(
        "--no-open",
        action="store_true",
        help="Do not automatically open the browser.",
    )
    return parser


def build_plugin_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="aeckit-studio plugin",
        description="Install, list, and remove aeckit/studio plugins.",
    )
    sub = parser.add_subparsers(dest="action", required=True)

    p_list = sub.add_parser("list", help="List installed plugins.")
    p_list.add_argument("--dest", default=None, help="Plugin directory to list (default: ~/.aeckit/plugins).")
    p_list.add_argument("--workspace", default=None, help="List workspace-local plugins under <workspace>/.studio-plugins.")
    p_list.add_argument("--json", action="store_true", dest="as_json", help="Emit JSON output.")

    p_install = sub.add_parser(
        "install",
        help="Install a plugin from a local directory, .zip/.tar.gz archive, HTTP(S) URL, or github:owner/repo[@tag].",
    )
    p_install.add_argument("source", help="Local path, archive, URL, or github:owner/repo[@tag].")
    p_install.add_argument("--symlink", action="store_true", help="Symlink a local directory instead of copying (for dev).")
    p_install.add_argument("--force", "-f", action="store_true", help="Overwrite an existing plugin with the same id.")
    p_install.add_argument("--dest", default=None, help="Destination plugin directory (default: ~/.aeckit/plugins).")
    p_install.add_argument("--workspace", default=None, help="Install into <workspace>/.studio-plugins instead of ~/.aeckit/plugins.")
    p_install.add_argument(
        "--enable",
        action="store_true",
        help="Enable the plugin in <workspace>/.aeckit-studio.json (defaults to current working directory).",
    )
    p_install.add_argument("--json", action="store_true", dest="as_json", help="Emit JSON output.")

    p_remove = sub.add_parser("remove", aliases=["rm", "uninstall"], help="Remove an installed plugin by id.")
    p_remove.add_argument("plugin_id", help="ID of the plugin to remove.")
    p_remove.add_argument("--dest", default=None, help="Plugin directory (default: ~/.aeckit/plugins).")
    p_remove.add_argument("--workspace", default=None, help="Remove from <workspace>/.studio-plugins instead of ~/.aeckit/plugins.")
    p_remove.add_argument("--json", action="store_true", dest="as_json", help="Emit JSON output.")

    return parser


def _resolve_plugin_dest(dest: Optional[str], workspace: Optional[str]) -> Path:
    if dest:
        return Path(dest).expanduser().resolve()
    if workspace:
        return (Path(workspace).expanduser().resolve() / ".studio-plugins").resolve()
    return default_user_plugins_dir()


def run_plugin_cli(argv: List[str]) -> int:
    args = build_plugin_parser().parse_args(argv)
    dest_dir = _resolve_plugin_dest(args.dest, args.workspace)

    try:
        if args.action == "list":
            items = list_installed_plugins(dest_dir)
            if args.as_json:
                print(json.dumps({"dest": str(dest_dir), "plugins": items}, indent=2))
                return 0
            if not items:
                print(f"No plugins installed in {dest_dir}")
                return 0
            print(f"Installed plugins in {dest_dir}:")
            for item in items:
                suffix = f" -> {item['symlinkTarget']}" if item.get("isSymlink") else ""
                print(f"  {item['id']}  v{item['version']}  ({item['name']}){suffix}")
            return 0

        if args.action == "install":
            result = install_plugin(
                args.source,
                dest_dir=dest_dir,
                symlink=args.symlink,
                force=args.force,
            )
            if args.enable:
                ws_root = Path(args.workspace or ".").expanduser().resolve()
                mgr = PluginManager(
                    store=LocalFsWorkspaceStore(ws_root),
                    user_plugins_dir=dest_dir if not args.workspace else default_user_plugins_dir(),
                )
                mgr.set_plugin_enabled(result["id"], True)
                result["enabledIn"] = str(ws_root / ".aeckit-studio.json")

            if args.as_json:
                print(json.dumps(result, indent=2))
            else:
                mode = "symlinked" if result.get("isSymlink") else "installed"
                print(f"Plugin '{result['id']}' v{result['version']} {mode} to {result['path']}")
                if result.get("enabledIn"):
                    print(f"Enabled in {result['enabledIn']}")
            return 0

        if args.action in {"remove", "rm", "uninstall"}:
            result = remove_plugin(args.plugin_id, dest_dir=dest_dir)
            if args.as_json:
                print(json.dumps(result, indent=2))
            else:
                print(f"Removed plugin '{result['id']}' from {result['path']}")
            return 0
    except (PluginInstallError, KeyError) as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 1

    return 0


def _is_plugin_subcommand(argv: List[str]) -> bool:
    if not argv or argv[0] != "plugin":
        return False
    if len(argv) == 1:
        return not Path("plugin").is_dir()
    if argv[1] in {"install", "list", "remove", "rm", "uninstall", "-h", "--help"}:
        return True
    return not Path("plugin").is_dir()


def main(argv: Optional[List[str]] = None) -> None:
    raw_argv = list(sys.argv[1:] if argv is None else argv)
    if _is_plugin_subcommand(raw_argv):
        code = run_plugin_cli(raw_argv[1:])
        raise SystemExit(code)

    args = build_parser().parse_args(raw_argv)
    workspace_path = Path(args.workspace).expanduser().resolve()
    extra_dirs = [Path(p) for p in args.plugin_dir]

    app = create_app(workspace_path=workspace_path, extra_plugin_dirs=extra_dirs)
    url = f"http://{args.host}:{args.port}"
    print(f"aeckit/studio serving workspace: {workspace_path}")
    print(f"Local URL: {url}")

    if not args.no_open:
        def _open_later() -> None:
            time.sleep(0.8)
            webbrowser.open(url)

        threading.Thread(target=_open_later, daemon=True).start()

    uvicorn.run(app, host=args.host, port=args.port, log_level="info")


if __name__ == "__main__":
    main()

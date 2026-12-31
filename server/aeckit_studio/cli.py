"""CLI entry point for launching aeckit-studio."""

from __future__ import annotations

import argparse
import threading
import time
import webbrowser
from pathlib import Path
from typing import List, Optional

import uvicorn

from .app import create_app


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="aeckit-studio",
        description="Launch the aeckit/studio local-first workbench for a workspace directory.",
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


def main(argv: Optional[List[str]] = None) -> None:
    args = build_parser().parse_args(argv)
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

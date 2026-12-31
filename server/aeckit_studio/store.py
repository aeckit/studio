"""WorkspaceStore abstraction and local filesystem implementation."""

from __future__ import annotations

import base64
import fnmatch
import json
import mimetypes
import os
import shutil
import subprocess
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Dict, List, Optional, Protocol, Set

DEFAULT_IGNORED_NAMES: Set[str] = {
    ".git",
    ".venv",
    "venv",
    "__pycache__",
    "node_modules",
    ".pytest_cache",
    ".mypy_cache",
    ".ruff_cache",
    ".DS_Store",
}

DEFAULT_IGNORED_GLOBS: List[str] = [
    "*.egg-info",
    "*.pyc",
    "*.pyo",
]

BINARY_EXTENSIONS: Set[str] = {
    ".png",
    ".jpg",
    ".jpeg",
    ".gif",
    ".webp",
    ".ico",
    ".bmp",
    ".pdf",
    ".zip",
    ".tar",
    ".gz",
    ".woff",
    ".woff2",
    ".ttf",
    ".otf",
    ".exe",
    ".dll",
    ".so",
    ".dylib",
}


class WorkspacePathError(ValueError):
    """Raised when a requested path escapes or is invalid for the workspace."""


class WorkspaceStore(Protocol):
    """Abstract file storage seam (LocalFS today, cloud/S3 plugin later)."""

    @property
    def root(self) -> Path: ...

    @property
    def name(self) -> str: ...

    def list_tree(self, include_hidden: bool = False) -> List[Dict[str, Any]]: ...

    def list_files(self, include_hidden: bool = False) -> List[str]: ...

    def read_file(self, rel_path: str) -> Dict[str, Any]: ...

    def write_file(self, rel_path: str, content: str, expected_mtime: Optional[float] = None) -> Dict[str, Any]: ...

    def create_entry(self, rel_path: str, kind: str = "file", content: str = "") -> Dict[str, Any]: ...

    def rename_entry(self, old_path: str, new_path: str) -> Dict[str, Any]: ...

    def delete_entry(self, rel_path: str) -> None: ...

    def stat(self, rel_path: str) -> Dict[str, Any]: ...

    def git_info(self) -> Dict[str, Any]: ...

    def detect_venv_bin(self) -> Optional[Path]: ...


@dataclass
class ConflictError(Exception):
    """Raised when a file was modified externally since expected_mtime."""

    path: str
    current_mtime: float


def is_ignored_name(name: str, include_hidden: bool = False) -> bool:
    if name in DEFAULT_IGNORED_NAMES:
        return True
    for pattern in DEFAULT_IGNORED_GLOBS:
        if fnmatch.fnmatch(name, pattern):
            return True
    if not include_hidden and name.startswith("."):
        return True
    return False


class LocalFsWorkspaceStore:
    """Local filesystem implementation of WorkspaceStore with strict containment."""

    def __init__(self, root: Path) -> None:
        resolved = Path(root).expanduser().resolve()
        if not resolved.exists() or not resolved.is_dir():
            raise WorkspacePathError(f"Workspace directory does not exist: {resolved}")
        self._root = resolved

    @property
    def root(self) -> Path:
        return self._root

    @property
    def name(self) -> str:
        return self._root.name

    def resolve_path(self, rel_path: str) -> Path:
        cleaned = (rel_path or "").strip().lstrip("/")
        if not cleaned:
            raise WorkspacePathError("Path must not be empty.")
        candidate = (self._root / cleaned).resolve()
        try:
            candidate.relative_to(self._root)
        except ValueError as exc:
            raise WorkspacePathError(f"Path escapes workspace root: {rel_path}") from exc
        return candidate

    def to_rel_path(self, path: Path) -> str:
        return path.resolve().relative_to(self._root).as_posix()

    def _is_binary(self, path: Path) -> bool:
        if path.suffix.lower() in BINARY_EXTENSIONS:
            return True
        try:
            with open(path, "rb") as handle:
                chunk = handle.read(4096)
            return b"\x00" in chunk
        except OSError:
            return False

    def list_tree(self, include_hidden: bool = False) -> List[Dict[str, Any]]:
        git_status = self.git_info().get("files", {})

        def build(directory: Path) -> List[Dict[str, Any]]:
            nodes: List[Dict[str, Any]] = []
            try:
                entries = sorted(
                    directory.iterdir(),
                    key=lambda p: (not p.is_dir(), p.name.lower()),
                )
            except OSError:
                return nodes

            for entry in entries:
                if is_ignored_name(entry.name, include_hidden=include_hidden):
                    continue
                rel = entry.relative_to(self._root).as_posix()
                if entry.is_dir():
                    nodes.append(
                        {
                            "name": entry.name,
                            "path": rel,
                            "kind": "directory",
                            "children": build(entry),
                        }
                    )
                else:
                    nodes.append(
                        {
                            "name": entry.name,
                            "path": rel,
                            "kind": "file",
                            "gitStatus": git_status.get(rel),
                        }
                    )
            return nodes

        return build(self._root)

    def list_files(self, include_hidden: bool = False) -> List[str]:
        results: List[str] = []
        for dirpath, dirnames, filenames in os.walk(self._root):
            dirnames[:] = sorted(
                d for d in dirnames if not is_ignored_name(d, include_hidden=include_hidden)
            )
            base = Path(dirpath)
            for fname in sorted(filenames):
                if is_ignored_name(fname, include_hidden=include_hidden):
                    continue
                results.append((base / fname).relative_to(self._root).as_posix())
        return results

    def read_file(self, rel_path: str) -> Dict[str, Any]:
        target = self.resolve_path(rel_path)
        if not target.exists() or not target.is_file():
            raise FileNotFoundError(f"File not found: {rel_path}")

        stat_res = target.stat()
        mime_type, _ = mimetypes.guess_type(str(target))
        if target.suffix.lower() == ".svg":
            mime_type = "image/svg+xml"
        is_binary = self._is_binary(target)

        if is_binary:
            raw = target.read_bytes()
            content = base64.b64encode(raw).decode("ascii")
            encoding = "base64"
        else:
            content = target.read_text(encoding="utf-8", errors="replace")
            encoding = "utf-8"

        return {
            "path": self.to_rel_path(target),
            "name": target.name,
            "content": content,
            "encoding": encoding,
            "isBinary": is_binary,
            "mimeType": mime_type or "text/plain",
            "size": stat_res.st_size,
            "mtime": stat_res.st_mtime,
        }

    def write_file(
        self,
        rel_path: str,
        content: str,
        expected_mtime: Optional[float] = None,
    ) -> Dict[str, Any]:
        target = self.resolve_path(rel_path)
        if target.exists() and target.is_dir():
            raise IsADirectoryError(f"Cannot write to directory: {rel_path}")

        if expected_mtime is not None and target.exists():
            current_mtime = target.stat().st_mtime
            if abs(current_mtime - expected_mtime) > 1e-3:
                raise ConflictError(path=rel_path, current_mtime=current_mtime)

        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(content, encoding="utf-8")
        stat_res = target.stat()
        return {
            "path": self.to_rel_path(target),
            "size": stat_res.st_size,
            "mtime": stat_res.st_mtime,
        }

    def create_entry(self, rel_path: str, kind: str = "file", content: str = "") -> Dict[str, Any]:
        target = self.resolve_path(rel_path)
        if target.exists():
            raise FileExistsError(f"Path already exists: {rel_path}")
        if kind == "directory":
            target.mkdir(parents=True, exist_ok=False)
            return {"path": self.to_rel_path(target), "kind": "directory"}
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(content, encoding="utf-8")
        stat_res = target.stat()
        return {
            "path": self.to_rel_path(target),
            "kind": "file",
            "mtime": stat_res.st_mtime,
        }

    def rename_entry(self, old_path: str, new_path: str) -> Dict[str, Any]:
        src = self.resolve_path(old_path)
        dst = self.resolve_path(new_path)
        if not src.exists():
            raise FileNotFoundError(f"Source path not found: {old_path}")
        if dst.exists():
            raise FileExistsError(f"Destination path already exists: {new_path}")
        dst.parent.mkdir(parents=True, exist_ok=True)
        src.rename(dst)
        return {
            "oldPath": old_path,
            "newPath": self.to_rel_path(dst),
            "kind": "directory" if dst.is_dir() else "file",
        }

    def delete_entry(self, rel_path: str) -> None:
        target = self.resolve_path(rel_path)
        if not target.exists():
            raise FileNotFoundError(f"Path not found: {rel_path}")
        if target == self._root:
            raise WorkspacePathError("Cannot delete workspace root.")
        if target.is_dir():
            shutil.rmtree(target)
        else:
            target.unlink()

    def stat(self, rel_path: str) -> Dict[str, Any]:
        target = self.resolve_path(rel_path)
        if not target.exists():
            raise FileNotFoundError(f"Path not found: {rel_path}")
        st = target.stat()
        return {
            "path": self.to_rel_path(target),
            "kind": "directory" if target.is_dir() else "file",
            "size": st.st_size,
            "mtime": st.st_mtime,
        }

    def git_info(self) -> Dict[str, Any]:
        if not (self._root / ".git").exists():
            return {"isRepo": False, "branch": None, "files": {}}

        branch: Optional[str] = None
        files: Dict[str, str] = {}
        try:
            branch_proc = subprocess.run(
                ["git", "rev-parse", "--abbrev-ref", "HEAD"],
                cwd=str(self._root),
                capture_output=True,
                text=True,
                timeout=2,
            )
            if branch_proc.returncode == 0:
                branch = branch_proc.stdout.strip() or None

            status_proc = subprocess.run(
                ["git", "status", "--porcelain"],
                cwd=str(self._root),
                capture_output=True,
                text=True,
                timeout=2,
            )
            if status_proc.returncode == 0:
                for line in status_proc.stdout.splitlines():
                    if len(line) < 4:
                        continue
                    code = line[:2].strip() or "M"
                    raw_path = line[3:].strip()
                    if " -> " in raw_path:
                        raw_path = raw_path.split(" -> ", 1)[1].strip()
                    raw_path = raw_path.strip('"')
                    files[raw_path] = "?" if code == "??" else code[0]
        except (OSError, subprocess.SubprocessError):
            pass

        return {"isRepo": True, "branch": branch, "files": files}

    def detect_venv_bin(self) -> Optional[Path]:
        for candidate in (self._root / ".venv" / "bin", self._root / "venv" / "bin"):
            if candidate.is_dir():
                return candidate
        return None

    def active_project(self) -> Optional[Dict[str, Optional[str]]]:
        """Read optional active project pointer from `.aeckit` if present."""
        cfg_file = self._root / ".aeckit"
        if not cfg_file.is_file():
            return None
        try:
            raw = json.loads(cfg_file.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            return None
        if not isinstance(raw, dict):
            return None
        company = raw.get("company")
        project = raw.get("project")
        if not company and not project:
            return None
        return {
            "company": str(company) if company else None,
            "project": str(project) if project else None,
        }

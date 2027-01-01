"""Plugin installation, listing, and removal for aeckit/studio."""

from __future__ import annotations

import json
import re
import shutil
import sys
import tarfile
import tempfile
import urllib.error
import urllib.request
import zipfile
from pathlib import Path
from typing import Any, Dict, List, Optional

from .plugins import MANIFEST_FILENAME, PluginManifest

SAFE_PLUGIN_ID_RE = re.compile(r"^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$")
MAX_DOWNLOAD_BYTES = 50 * 1024 * 1024  # 50 MiB


class PluginInstallError(ValueError):
    """Raised when a plugin source cannot be resolved, validated, or installed."""


def default_user_plugins_dir() -> Path:
    return (Path.home() / ".aeckit" / "plugins").resolve()


def _validate_plugin_id(plugin_id: str) -> str:
    cleaned = plugin_id.strip()
    if not SAFE_PLUGIN_ID_RE.match(cleaned) or ".." in cleaned:
        raise PluginInstallError(
            f"Invalid plugin id '{plugin_id}'. Must match {SAFE_PLUGIN_ID_RE.pattern}."
        )
    return cleaned


def _load_and_validate_manifest(plugin_dir: Path) -> PluginManifest:
    manifest_path = plugin_dir / MANIFEST_FILENAME
    if not manifest_path.is_file():
        raise PluginInstallError(
            f"Missing '{MANIFEST_FILENAME}' in '{plugin_dir}'."
        )
    try:
        raw = json.loads(manifest_path.read_text(encoding="utf-8"))
        manifest = PluginManifest.model_validate(raw)
    except Exception as exc:
        raise PluginInstallError(f"Invalid '{MANIFEST_FILENAME}': {exc}") from exc

    _validate_plugin_id(manifest.id)
    if manifest.entry and not (plugin_dir / manifest.entry).is_file():
        raise PluginInstallError(
            f"Manifest declares entry '{manifest.entry}', but file was not found in '{plugin_dir}'."
        )
    if manifest.actions and not (plugin_dir / manifest.actions).is_file():
        raise PluginInstallError(
            f"Manifest declares actions '{manifest.actions}', but file was not found in '{plugin_dir}'."
        )
    return manifest


def _find_manifest_root(extract_dir: Path) -> Path:
    """Locate the directory containing `aeckit-plugin.json` inside an extracted archive."""
    if (extract_dir / MANIFEST_FILENAME).is_file():
        return extract_dir

    children = [p for p in extract_dir.iterdir() if p.name not in {"__MACOSX", ".DS_Store"}]
    dirs = [p for p in children if p.is_dir()]
    if len(dirs) == 1 and (dirs[0] / MANIFEST_FILENAME).is_file():
        return dirs[0]

    matches = sorted(extract_dir.rglob(MANIFEST_FILENAME))
    if len(matches) == 1:
        return matches[0].parent
    if len(matches) > 1:
        raise PluginInstallError(
            f"Archive contains multiple '{MANIFEST_FILENAME}' files; specify a single-plugin bundle."
        )
    raise PluginInstallError(
        f"Archive does not contain '{MANIFEST_FILENAME}'."
    )


def _safe_extract_zip(archive_path: Path, dest_dir: Path) -> None:
    dest_resolved = dest_dir.resolve()
    with zipfile.ZipFile(archive_path, "r") as zf:
        for info in zf.infolist():
            member_path = (dest_resolved / info.filename).resolve()
            try:
                member_path.relative_to(dest_resolved)
            except ValueError as exc:
                raise PluginInstallError(
                    f"Unsafe path in zip archive: '{info.filename}'"
                ) from exc
        zf.extractall(dest_resolved)


def _safe_extract_tar(archive_path: Path, dest_dir: Path) -> None:
    dest_resolved = dest_dir.resolve()
    with tarfile.open(archive_path, "r:*") as tf:
        for member in tf.getmembers():
            if member.issym() or member.islnk():
                raise PluginInstallError(
                    f"Refusing to extract symlink from tar archive: '{member.name}'"
                )
            member_path = (dest_resolved / member.name).resolve()
            try:
                member_path.relative_to(dest_resolved)
            except ValueError as exc:
                raise PluginInstallError(
                    f"Unsafe path in tar archive: '{member.name}'"
                ) from exc
        if sys.version_info >= (3, 12):
            tf.extractall(dest_resolved, filter="data")
        else:
            tf.extractall(dest_resolved)


def _download_to_file(url: str, target: Path) -> None:
    req = urllib.request.Request(
        url,
        headers={"User-Agent": "aeckit-studio/0.1.0"},
    )
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            total = 0
            with target.open("wb") as out:
                while True:
                    chunk = resp.read(65536)
                    if not chunk:
                        break
                    total += len(chunk)
                    if total > MAX_DOWNLOAD_BYTES:
                        raise PluginInstallError(
                            f"Download exceeds maximum allowed size ({MAX_DOWNLOAD_BYTES // (1024 * 1024)} MB)."
                        )
                    out.write(chunk)
    except urllib.error.URLError as exc:
        raise PluginInstallError(f"Failed to download '{url}': {exc}") from exc


def _resolve_github_release_asset_url(spec: str) -> str:
    """Resolve `github:owner/repo[@tag]` to a release archive download URL."""
    cleaned = re.sub(r"^(github|gh):", "", spec.strip(), flags=re.IGNORECASE)
    if "@" in cleaned:
        repo_part, tag = cleaned.split("@", 1)
    else:
        repo_part, tag = cleaned, None

    if "/" not in repo_part or len(repo_part.split("/")) != 2:
        raise PluginInstallError(
            f"Invalid GitHub plugin spec '{spec}'. Expected 'github:owner/repo' or 'github:owner/repo@tag'."
        )
    owner, repo = repo_part.split("/", 1)
    api_url = (
        f"https://api.github.com/repos/{owner}/{repo}/releases/tags/{tag}"
        if tag
        else f"https://api.github.com/repos/{owner}/{repo}/releases/latest"
    )
    req = urllib.request.Request(
        api_url,
        headers={
            "Accept": "application/vnd.github+json",
            "User-Agent": "aeckit-studio/0.1.0",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=20) as resp:
            release = json.loads(resp.read().decode("utf-8"))
    except urllib.error.URLError as exc:
        raise PluginInstallError(
            f"Could not fetch GitHub release metadata for '{owner}/{repo}': {exc}"
        ) from exc

    assets = release.get("assets") or []
    archive_exts = (".zip", ".tar.gz", ".tgz")
    archive_assets = [
        a for a in assets
        if isinstance(a, dict)
        and str(a.get("name", "")).lower().endswith(archive_exts)
        and a.get("browser_download_url")
    ]
    preferred = [
        a for a in archive_assets
        if "studio-plugin" in str(a["name"]).lower() or "plugin" in str(a["name"]).lower()
    ]
    chosen = (preferred or archive_assets)[:1]
    if not chosen:
        raise PluginInstallError(
            f"No plugin archive (.zip/.tar.gz) found in GitHub release for '{owner}/{repo}'."
        )
    return str(chosen[0]["browser_download_url"])


def _extract_archive(archive_path: Path, extract_dir: Path) -> Path:
    lower = archive_path.name.lower()
    if lower.endswith(".zip") or zipfile.is_zipfile(archive_path):
        _safe_extract_zip(archive_path, extract_dir)
    elif lower.endswith((".tar.gz", ".tgz", ".tar")) or tarfile.is_tarfile(archive_path):
        _safe_extract_tar(archive_path, extract_dir)
    else:
        raise PluginInstallError(
            f"Unsupported archive format: '{archive_path.name}'. Expected .zip or .tar.gz."
        )
    return _find_manifest_root(extract_dir)


def _remove_existing_target(target: Path) -> None:
    if target.is_symlink() or target.is_file():
        target.unlink()
    elif target.is_dir():
        shutil.rmtree(target)


def install_plugin(
    source: str,
    dest_dir: Optional[Path] = None,
    *,
    symlink: bool = False,
    force: bool = False,
) -> Dict[str, Any]:
    """Install a plugin from a local directory, local archive, HTTP(S) URL, or `github:owner/repo[@tag]`."""
    raw_source = (source or "").strip()
    if not raw_source:
        raise PluginInstallError("Plugin source must not be empty.")

    plugins_dest = (dest_dir or default_user_plugins_dir()).expanduser().resolve()
    plugins_dest.mkdir(parents=True, exist_ok=True)

    is_github = bool(re.match(r"^(github|gh):", raw_source, flags=re.IGNORECASE))
    is_http = raw_source.startswith(("http://", "https://"))

    if is_github or is_http:
        if symlink:
            raise PluginInstallError("--symlink is only supported for local directory sources.")
        download_url = _resolve_github_release_asset_url(raw_source) if is_github else raw_source
        with tempfile.TemporaryDirectory(prefix="aeckit-plugin-dl-") as tmp_str:
            tmp_root = Path(tmp_str)
            url_name = Path(download_url.split("?", 1)[0]).name or "plugin.zip"
            archive_file = tmp_root / url_name
            extract_dir = tmp_root / "extracted"
            extract_dir.mkdir()
            _download_to_file(download_url, archive_file)
            plugin_src = _extract_archive(archive_file, extract_dir)
            manifest = _load_and_validate_manifest(plugin_src)
            target = plugins_dest / manifest.id
            if target.exists() or target.is_symlink():
                if not force:
                    raise PluginInstallError(
                        f"Plugin '{manifest.id}' is already installed at '{target}'. Use --force to overwrite."
                    )
                _remove_existing_target(target)
            shutil.copytree(plugin_src, target)
            return {
                "id": manifest.id,
                "name": manifest.name,
                "version": manifest.version,
                "path": str(target),
                "isSymlink": False,
                "source": download_url,
            }

    local_path = Path(raw_source).expanduser().resolve()
    if not local_path.exists():
        raise PluginInstallError(f"Plugin source not found: '{raw_source}'")

    if local_path.is_file():
        if symlink:
            raise PluginInstallError("--symlink is only supported for local directory sources.")
        with tempfile.TemporaryDirectory(prefix="aeckit-plugin-arc-") as tmp_str:
            extract_dir = Path(tmp_str) / "extracted"
            extract_dir.mkdir()
            plugin_src = _extract_archive(local_path, extract_dir)
            manifest = _load_and_validate_manifest(plugin_src)
            target = plugins_dest / manifest.id
            if target.exists() or target.is_symlink():
                if not force:
                    raise PluginInstallError(
                        f"Plugin '{manifest.id}' is already installed at '{target}'. Use --force to overwrite."
                    )
                _remove_existing_target(target)
            shutil.copytree(plugin_src, target)
            return {
                "id": manifest.id,
                "name": manifest.name,
                "version": manifest.version,
                "path": str(target),
                "isSymlink": False,
                "source": str(local_path),
            }

    # Local directory source
    manifest = _load_and_validate_manifest(local_path)
    target = plugins_dest / manifest.id
    if target.exists() or target.is_symlink():
        if not force:
            raise PluginInstallError(
                f"Plugin '{manifest.id}' is already installed at '{target}'. Use --force to overwrite."
            )
        _remove_existing_target(target)

    if symlink:
        target.symlink_to(local_path, target_is_directory=True)
    else:
        shutil.copytree(local_path, target)

    return {
        "id": manifest.id,
        "name": manifest.name,
        "version": manifest.version,
        "path": str(target),
        "isSymlink": symlink,
        "symlinkTarget": str(local_path) if symlink else None,
        "source": str(local_path),
    }


def list_installed_plugins(dest_dir: Optional[Path] = None) -> List[Dict[str, Any]]:
    """List plugins installed inside `dest_dir` (defaults to `~/.aeckit/plugins/`)."""
    plugins_dest = (dest_dir or default_user_plugins_dir()).expanduser().resolve()
    if not plugins_dest.exists() or not plugins_dest.is_dir():
        return []

    items: List[Dict[str, Any]] = []
    for child in sorted(plugins_dest.iterdir(), key=lambda p: p.name.lower()):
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
        is_link = child.is_symlink()
        items.append(
            {
                "id": manifest.id,
                "name": manifest.name,
                "version": manifest.version,
                "description": manifest.description,
                "path": str(child),
                "isSymlink": is_link,
                "symlinkTarget": str(child.resolve()) if is_link else None,
            }
        )
    return items


def remove_plugin(plugin_id: str, dest_dir: Optional[Path] = None) -> Dict[str, Any]:
    """Remove an installed plugin by id from `dest_dir` (defaults to `~/.aeckit/plugins/`)."""
    cleaned_id = _validate_plugin_id(plugin_id)
    plugins_dest = (dest_dir or default_user_plugins_dir()).expanduser().resolve()
    if not plugins_dest.exists() or not plugins_dest.is_dir():
        raise KeyError(f"Plugin '{cleaned_id}' is not installed in '{plugins_dest}'.")

    # Match by directory name first, or by manifest.id inside any child directory
    target: Optional[Path] = None
    direct = plugins_dest / cleaned_id
    if direct.exists() or direct.is_symlink():
        target = direct
    else:
        for child in plugins_dest.iterdir():
            if not child.is_dir():
                continue
            manifest_path = child / MANIFEST_FILENAME
            if not manifest_path.is_file():
                continue
            try:
                raw = json.loads(manifest_path.read_text(encoding="utf-8"))
                if isinstance(raw, dict) and raw.get("id") == cleaned_id:
                    target = child
                    break
            except Exception:
                continue

    if target is None:
        raise KeyError(f"Plugin '{cleaned_id}' is not installed in '{plugins_dest}'.")

    # Safety check: ensure target's parent is plugins_dest (never traverse outside)
    if target.parent.resolve() != plugins_dest:
        raise PluginInstallError(f"Refusing to remove path outside '{plugins_dest}'.")

    was_symlink = target.is_symlink()
    _remove_existing_target(target)
    return {
        "id": cleaned_id,
        "path": str(target),
        "wasSymlink": was_symlink,
    }

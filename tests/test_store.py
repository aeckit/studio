from __future__ import annotations

from pathlib import Path

import pytest

from aeckit_studio.store import ConflictError, LocalFsWorkspaceStore, WorkspacePathError


def test_store_crud_and_ignores(tmp_path: Path) -> None:
    # Seed normal files and ignored dirs
    (tmp_path / "README.md").write_text("# Hello\n", encoding="utf-8")
    (tmp_path / ".aeckit").write_text('{"company": "nmne"}', encoding="utf-8")
    (tmp_path / ".venv" / "bin").mkdir(parents=True)
    (tmp_path / ".venv" / "bin" / "python").write_text("", encoding="utf-8")
    (tmp_path / "foo.egg-info").mkdir()
    (tmp_path / "foo.egg-info" / "PKG-INFO").write_text("", encoding="utf-8")

    store = LocalFsWorkspaceStore(tmp_path)
    assert store.detect_venv_bin() == (tmp_path / ".venv" / "bin").resolve()

    visible = store.list_files(include_hidden=False)
    assert visible == ["README.md"]

    with_hidden = store.list_files(include_hidden=True)
    assert ".aeckit" in with_hidden
    assert not any(p.startswith(".venv/") for p in with_hidden)
    assert not any("egg-info" in p for p in with_hidden)

    # Create, read, write, rename, delete
    store.create_entry("notes/check.json", kind="file", content='{"ok": true}')
    payload = store.read_file("notes/check.json")
    assert payload["content"] == '{"ok": true}'
    assert payload["isBinary"] is False

    # Conflict check on stale mtime
    with pytest.raises(ConflictError):
        store.write_file("notes/check.json", '{"ok": false}', expected_mtime=payload["mtime"] - 50)

    updated = store.write_file("notes/check.json", '{"ok": 2}', expected_mtime=payload["mtime"])
    assert updated["path"] == "notes/check.json"

    store.rename_entry("notes/check.json", "notes/renamed.json")
    assert "notes/renamed.json" in store.list_files()

    store.delete_entry("notes")
    assert "notes/renamed.json" not in store.list_files()


def test_store_blocks_path_traversal(tmp_path: Path) -> None:
    store = LocalFsWorkspaceStore(tmp_path)
    with pytest.raises(WorkspacePathError):
        store.resolve_path("../outside.txt")
    with pytest.raises(WorkspacePathError):
        store.resolve_path("a/../../outside.txt")


def test_svg_read_as_text_with_svg_mime(tmp_path: Path) -> None:
    svg_text = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"></svg>'
    (tmp_path / "diagram.svg").write_text(svg_text, encoding="utf-8")

    store = LocalFsWorkspaceStore(tmp_path)
    payload = store.read_file("diagram.svg")
    assert payload["isBinary"] is False
    assert payload["mimeType"] == "image/svg+xml"
    assert payload["content"] == svg_text

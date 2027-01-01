from __future__ import annotations

import json
import tarfile
import zipfile
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from aeckit_studio.app import create_app
from aeckit_studio.cli import run_plugin_cli
from aeckit_studio.plugin_installer import (
    PluginInstallError,
    install_plugin,
    list_installed_plugins,
    remove_plugin,
)


def _make_plugin_dir(root: Path, plugin_id: str = "demo-tool", version: str = "0.2.0") -> Path:
    pdir = root / plugin_id
    pdir.mkdir(parents=True, exist_ok=True)
    (pdir / "aeckit-plugin.json").write_text(
        json.dumps(
            {
                "id": plugin_id,
                "name": f"Demo {plugin_id}",
                "version": version,
                "description": "Sample installable plugin",
                "entry": "index.js",
            }
        ),
        encoding="utf-8",
    )
    (pdir / "index.js").write_text(
        "export function mount(el) { el.textContent = 'demo'; return () => {}; }\n",
        encoding="utf-8",
    )
    return pdir


def test_install_list_remove_local_dir_and_symlink(tmp_path: Path) -> None:
    src = _make_plugin_dir(tmp_path / "src", "my-plugin", "1.0.0")
    dest = tmp_path / "installed"

    # Copy install
    res = install_plugin(str(src), dest_dir=dest)
    assert res["id"] == "my-plugin"
    assert res["isSymlink"] is False
    assert (dest / "my-plugin" / "index.js").is_file()

    # Duplicate without --force must fail
    with pytest.raises(PluginInstallError):
        install_plugin(str(src), dest_dir=dest)

    # Symlink overwrite with --force
    res_link = install_plugin(str(src), dest_dir=dest, symlink=True, force=True)
    assert res_link["isSymlink"] is True
    assert (dest / "my-plugin").is_symlink()

    listed = list_installed_plugins(dest)
    assert len(listed) == 1
    assert listed[0]["id"] == "my-plugin"
    assert listed[0]["isSymlink"] is True

    # Remove symlink without touching original source directory
    removed = remove_plugin("my-plugin", dest_dir=dest)
    assert removed["wasSymlink"] is True
    assert not (dest / "my-plugin").exists()
    assert src.is_dir()
    assert list_installed_plugins(dest) == []


def test_install_from_zip_and_targz_and_reject_zipslip(tmp_path: Path) -> None:
    src = _make_plugin_dir(tmp_path / "src", "zip-plugin", "0.5.0")
    dest = tmp_path / "installed"

    # Zip with nested top-level folder (standard GitHub release layout)
    zip_path = tmp_path / "zip-plugin-v0.5.0.zip"
    with zipfile.ZipFile(zip_path, "w") as zf:
        for f in src.iterdir():
            zf.write(f, arcname=f"zip-plugin-bundle/{f.name}")

    res = install_plugin(str(zip_path), dest_dir=dest)
    assert res["id"] == "zip-plugin"
    assert (dest / "zip-plugin" / "aeckit-plugin.json").is_file()

    # Tar.gz archive
    src2 = _make_plugin_dir(tmp_path / "src2", "tar-plugin", "0.3.0")
    tar_path = tmp_path / "tar-plugin.tar.gz"
    with tarfile.open(tar_path, "w:gz") as tf:
        for f in src2.iterdir():
            tf.add(f, arcname=f"dist/{f.name}")

    res2 = install_plugin(str(tar_path), dest_dir=dest)
    assert res2["id"] == "tar-plugin"
    assert (dest / "tar-plugin" / "index.js").is_file()

    # Malicious ZipSlip archive must be rejected
    evil_zip = tmp_path / "evil.zip"
    with zipfile.ZipFile(evil_zip, "w") as zf:
        zf.writestr("../escape.txt", "pwned")
    with pytest.raises(PluginInstallError, match="Unsafe path"):
        install_plugin(str(evil_zip), dest_dir=dest)


def test_plugin_cli_and_http_api(
    tmp_path: Path,
    capsys: pytest.CaptureFixture[str],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    workspace = tmp_path / "ws"
    workspace.mkdir()
    monkeypatch.chdir(workspace)
    user_plugins = tmp_path / "user-plugins"
    src = _make_plugin_dir(tmp_path / "src", "cli-installed", "0.1.0")

    # CLI install with --enable
    code = run_plugin_cli(
        [
            "install",
            str(src),
            "--dest",
            str(user_plugins),
            "--enable",
            "--json",
        ]
    )
    assert code == 0
    payload = json.loads(capsys.readouterr().out)
    assert payload["id"] == "cli-installed"

    # CLI list
    code = run_plugin_cli(["list", "--dest", str(user_plugins), "--json"])
    assert code == 0
    listed = json.loads(capsys.readouterr().out)
    assert [p["id"] for p in listed["plugins"]] == ["cli-installed"]

    # CLI remove
    code = run_plugin_cli(["remove", "cli-installed", "--dest", str(user_plugins)])
    assert code == 0
    assert "Removed plugin 'cli-installed'" in capsys.readouterr().out

    # FastAPI endpoints: POST /api/plugins/install & DELETE /api/plugins/{id}
    app = create_app(workspace_path=workspace, user_plugins_dir=user_plugins, enable_watcher=False)
    client = TestClient(app)

    r_install = client.post(
        "/api/plugins/install",
        json={"source": str(src), "symlink": False, "force": True, "enable": True},
    )
    assert r_install.status_code == 200
    body = r_install.json()
    assert body["installed"]["id"] == "cli-installed"
    assert any(p["id"] == "cli-installed" and p["enabled"] for p in body["plugins"])

    r_del = client.delete("/api/plugins/cli-installed")
    assert r_del.status_code == 200
    assert not any(p["id"] == "cli-installed" for p in r_del.json()["plugins"])

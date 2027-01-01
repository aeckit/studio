# aeckit/studio Plugin Authoring SOP

Standard operating procedure for building compatible plugins for `aeckit/studio` across `aeckit-org`, `aeclib-org`, firm workspaces, and third-party tools.

---

## 1. Core Principles

1. **Zero dependency on `aeckit-studio`:** Plugins must never `import aeckit_studio` in Python or rely on internal Studio symbols in JavaScript. Only use the documented `(payload, ctx)` and `(container, host)` contracts.
2. **Workspace files are the Single Source of Truth:** Read and write workspace files through `ctx.store` (backend) or `host.readFile` / `host.writeFile` (frontend) so live file watching, Git diffs, and future cloud `WorkspaceStore` plugins work automatically.
3. **`.venv` Isolation Rule (Critical for Python & CLI plugins):**
   `actions.py` executes inside **`studio`'s own Python interpreter**, whereas workspace packages (`aeckit-cli`, `aeclib`, `skill-modules`, firm packages) live inside **`<workspace>/.venv`** (which may be a different Python version).
   - Keep `actions.py` limited to Python standard library code.
   - Always invoke workspace CLIs and Python packages via `await ctx.run_cli([...])`, which automatically prepends `<workspace>/.venv/bin` to `PATH` and sets `cwd` to the workspace root.
   - Never use `shell=True`; always pass an explicit argv list.
4. **Self-contained frontend bundles:** Any plugin shipping `"entry"` JavaScript must pre-bundle its own dependencies into a standalone browser ES module (no bare imports like `"solid-js"`). Style using Studio's inherited CSS custom properties (`--bg`, `--surface`, `--ink`, `--muted`, `--accent`, `--border`, `--border-strong`, `--font-display`, `--font-body`, `--font-mono` — plus the universal `--app-bg-main`, `--app-bg-panel`, `--app-bg-sidebar`, `--app-border`, `--app-text`, `--app-text-muted`, `--app-btn-bg`, `--app-btn-text`, `--app-accent` aliases) so Light and Dark mode adapt automatically everywhere.
5. **Clean teardown:** Every custom `mount(container, host)` must return a cleanup function that disposes UI roots, event listeners, WebGL/SVG resources, and `host.watch(...)` subscriptions.

---

## 2. Plugin Types: CLI vs. Python vs. Browser-TS / Node

| Aspect | **CLI Plugin** *(e.g. `aeckit-cli`, `pytest`)* | **Python Compute Plugin** *(e.g. `aeclib` calculators, firm scripts)* | **Browser-TS / Node Plugin** *(e.g. `DaC`, `aecviz`, `web-ifc`)* |
| :--- | :--- | :--- | :--- |
| **Execution runtime** | Subprocess via `ctx.run_cli([...])` using workspace `.venv` / `PATH` | Subprocess via `ctx.run_cli(["python", ...])` *(or stdlib in `actions.py`)* | **In the browser** via bundled ES module (`entry: "index.js"`). No Node server at runtime. |
| **UI tier** | **Tier 1 (Declarative)** — Studio renders buttons, inputs, output drawer | **Tier 1 (Declarative)** for forms/calcs, or **Tier 2** for rich trace/chart views | **Tier 2 (Custom `mount()`)** — interactive 2D/3D SVG, CAD, WebGL canvases |
| **Files shipped** | `aeckit-plugin.json` + `actions.py` | `aeckit-plugin.json` + `actions.py` (+ optional `index.js`) | `aeckit-plugin.json` + pre-bundled `index.js` (+ optional `actions.py`) |
| **End-user runtime required** | Target CLI installed in workspace `.venv` or `PATH` | Python packages installed in workspace `.venv` | **None** for browser-only plugins (Node/Vite is build-time only). Wrap Node CLIs via `ctx.run_cli(["node", ...])` if needed. |

---

## 3. Minimum Requirements & Manifest Contract

A plugin is a self-contained folder containing at minimum **`aeckit-plugin.json`** plus at least one capability (`actions`, `leftPanels`, `fileMatchers`, `views`, or `skills`).

### `aeckit-plugin.json` Schema

```json
{
  "id": "my-plugin",
  "name": "My Plugin",
  "version": "0.1.0",
  "description": "Short one-line description",
  "entry": "index.js",
  "actions": "actions.py",
  "fileMatchers": ["**/*.json"],
  "jsonTypeMatchers": ["CAD::*"],
  "views": [
    { "id": "overview", "title": "Overview", "description": "Optional summary" }
  ],
  "settings": [
    {
      "name": "autoOpenInspector",
      "label": "Auto-open inspector",
      "type": "boolean",
      "default": false
    }
  ],
  "leftPanels": [
    {
      "id": "main",
      "title": "My CLI",
      "icon": "terminal",
      "kind": "declarative",
      "sections": [
        {
          "title": "Actions",
          "commands": [
            {
              "id": "run-check",
              "label": "Run Check",
              "description": "Optional subtitle",
              "action": "run_check",
              "style": "primary",
              "fields": [
                {
                  "name": "mode",
                  "label": "Mode",
                  "type": "select",
                  "default": "dry-run",
                  "options": ["dry-run", "apply"],
                  "required": true
                }
              ]
            }
          ]
        }
      ]
    }
  ],
  "skills": ["SKILL.md"]
}
```

- **Required fields:** `id`, `name`.
- **Optional fields:** `version` (default `"0.1.0"`), `description`, `entry` (omit or `null` for zero-JS Tier-1 plugins), `actions`, `fileMatchers`, `jsonTypeMatchers` (glob patterns matched against top-level `type`, `schema`, or `$schema` of JSON files so JSON plugins never hijack unrelated files like `project.json`), `views`, `leftPanels`, `settings` (array of `PluginFieldSpec` items auto-rendered in Studio's Plugins panel and persisted in `.aeckit-studio.json`), `skills`.
- **Supported `leftPanels[].icon` values:** `"terminal"`, `"play"`, `"layers"`, `"sliders"`, `"box"`, `"grid"`, `"code"`, `"plugins"`.
- **Supported `fields[].type` values:** `"text"`, `"number"`, `"select"`, `"boolean"`.
- **Supported `commands[].style` values:** `"default"`, `"primary"`, `"danger"`.

---

## 4. Backend Actions Contract (`actions.py`)

Export either a dictionary `ACTIONS: dict[str, Callable]` or a function `get_actions() -> dict[str, Callable]`.

Action handlers may be sync or `async` and accept `()`, `(payload)`, or `(payload, ctx)`:

```python
from __future__ import annotations
from typing import Any, Dict


async def list_items(payload: Dict[str, Any], ctx: Any) -> Dict[str, Any]:
    res = await ctx.run_cli(["my-cli", "list"])
    return res


ACTIONS = {
    "list_items": list_items,
}
```

### `ctx` Properties & Helpers
- `ctx.workspace_root: Path` — Resolved workspace root directory.
- `ctx.store` — Active `WorkspaceStore` (`read_file`, `write_file`, `list_files`, etc.).
- `ctx.plugin_root: Path` — Resolved directory containing the plugin files.
- `ctx.venv_bin: Optional[Path]` — Detected `<workspace>/.venv/bin` if present.
- `await ctx.run_cli(args: list[str], timeout: float = 60.0, extra_env: dict[str, str] | None = None)` — Runs a subprocess safely in `workspace_root` with `.venv/bin` prepended to `PATH` and returns `{"command": [...], "returncode": int, "stdout": str, "stderr": str}`.

### Special Result Conventions
- Returning `{"returncode": ..., "stdout": ..., "stderr": ...}` renders cleanly in the Tier-1 monospace output drawer with exit-code status.
- Including `"openFile": "relative/path/to/file.json"` in any returned dict instructs Studio to automatically open that file in the Right Pane viewer.

---

## 5. Frontend Custom UI Contract (`entry: "index.js"`)

Export a `mount` function as an ES module:

```ts
export function mount(container: HTMLElement, host: StudioHost): () => void {
  const stopWatching = host.watch("drawings/**/*.json", () => {
    // reload visual canvas
  });

  // render into `container`...

  return () => {
    stopWatching();
    container.innerHTML = "";
  };
}
```

### `StudioHost` SDK
- `host.pluginId: string`
- `host.filePath?: string` (set for `fileMatchers` editors)
- `host.viewId?: string` (set for Right Pane `views`)
- `host.panelId?: string` (set for custom `leftPanels`)
- `host.inspector?: StudioInspectorHost` (present for Right Pane file editors & plugin views)
- `host.getSettings<T>()` / `host.onSettingsChange(cb)` (resolved per-workspace plugin settings)
- `host.readFile(path)` / `host.writeFile(path, content, expectedMtime?)` *(creates missing files and parent directories)* / `host.deleteFile(path)` / `host.listFiles(includeHidden?)`
- `host.watch(globPattern, callback)` → returns unsubscribe function
- `host.callAction(actionName, payload?)` → invokes `POST /api/plugins/{pluginId}/actions/{actionName}`
- `host.openFile(path)` → opens a workspace file in the Right Pane
- `host.openView(viewId, title?)` → opens a plugin view tab in the Right Pane (great for read-only catalogs/dashboards)
- `host.sendToChat(prompt)` → sends a prompt to the active Agent Chat session

### Right Inspector Contract (`StudioInspectorHost`)
Studio owns the collapsible, resizable Right Inspector pane (toggled via `[◨]` or `Cmd+I`, available in both the main window and popped-out file/plugin windows) with two built-in tabs: **`Properties`** (plugin-mounted UI) and **`JSON` / `Source`** (Studio's live CodeMirror 6 editor).

```ts
export type InspectorTab = "properties" | "source";

export interface StudioInspectorHost {
  readonly container: HTMLElement;          // Mount or <Portal> plugin inspector UI here
  setAvailable: (available: boolean) => void;
  setOpen: (open: boolean) => void;
  setTab: (tab: InspectorTab) => void;
  setTitle: (title: string) => void;        // Defaults to "Properties"
  setSourcePath: (path: string | null) => void; // Defaults to host.filePath
  isOpen: () => boolean;
  activeTab: () => InspectorTab;
  onChange: (cb: (state: { open: boolean; tab: InspectorTab }) => void) => () => void;
}
```
- The Right Inspector starts **collapsed** by default; plugins can honor a workspace setting (e.g. `autoOpenInspector`) and call `host.inspector.setOpen(true)` when desired.
- Studio keeps `container` mounted in the DOM (hidden via CSS when closed or viewing `JSON`), so framework portals (like SolidJS `<Portal>`) preserve state cleanly.

---

## 6. Repo Layout, Installation & Workspace Enablement

### Recommended Source Layout
- **Python / CLI repos** (e.g., `aeckit-cli`): `<package>/studio_plugin/` containing `aeckit-plugin.json` and `actions.py` (included via `[tool.setuptools.package-data]`).
- **TypeScript / UI repos** (e.g., `dac`, `aecviz`, `lateral-viz`): `packages/studio-plugin/` (or `studio-plugin/`) building `dist/aeckit-plugin.json` + self-contained `dist/index.js`.
- **Firm-private plugins** (e.g., `aec-nmne`): `<workspace>/.studio-plugins/<plugin-id>/` (auto-discovered with zero global installation).

### Discovery Order
Studio scans for subdirectories containing `aeckit-plugin.json` in priority order (first ID wins):
1. `<workspace>/.studio-plugins/*/`
2. `<workspace>/plugins/*/`
3. `~/.aeckit/plugins/*/` (global user plugins — managed by `aeckit-studio plugin`)
4. Any `--plugin-dir <path>` passed at launch
5. Installed Python packages declaring `[project.entry-points."aeckit_studio.plugins"]` *(auto-discovered with `source: "package"`)*

### Installing, Listing & Removing Plugins
```bash
# List installed plugins
aeckit-studio plugin list [--workspace DIR] [--json]

# Install from a local directory, .zip/.tar.gz archive, HTTP(S) URL, or GitHub release
aeckit-studio plugin install ./path/to/plugin-dist --symlink --enable
aeckit-studio plugin install github:aeckit/dac --enable
aeckit-studio plugin install https://example.com/my-plugin.zip

# Remove an installed plugin
aeckit-studio plugin remove dac
```

You can also install or remove user plugins directly inside Studio's **Plugins** panel (`+ Install` / `Remove`).

### Enablement
Plugins are disabled by default until enabled per workspace in **`.aeckit-studio.json`** (via the Plugins panel or `--enable`):

```json
{
  "enabledPlugins": ["aeckit-cli"]
}
```

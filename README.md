# aeckit/studio

Minimal, local-first, two-pane AI file workbench and plugin host.

## Quick Start

```bash
# 1. Install Python backend
python3 -m venv .venv
source .venv/bin/activate
pip install -e ".[dev]"

# 2. Build the SolidJS frontend
cd web && npm install && npm run build && cd ..

# 3. Launch against a workspace directory
aeckit-studio /path/to/workspace
```

## Development Mode (Live Reload)

Run the Python backend and Vite dev server in two terminals:

```bash
# Terminal 1: FastAPI backend (port 8765)
aeckit-studio /path/to/workspace --port 8765 --no-open

# Terminal 2: Vite frontend dev server (port 5173, proxies /api & /ws to :8765)
cd web && npm run dev
```

## Plugins

All domain capabilities (`aeckit-cli`, `DaC`, `aecviz`, firm scripts, etc.) are optional plugins. See [PLUGINS.md](./PLUGINS.md) for the Plugin Authoring SOP, manifest schema, and CLI / Python / Browser-TS contracts.

## License & Contributing

- Licensed under **GNU AGPL-3.0** (see [LICENSE](./LICENSE)).
- External contributions require agreement to [CLA.md](./CLA.md).
- Ecosystem libraries (`aeclib`, `schema`, `aecviz`, `aeckit-cli`, `skill-modules`, `dac`) remain permissively licensed (Apache-2.0 / MIT) with no CLA.

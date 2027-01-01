/** Framework-agnostic Plugin Host SDK and dynamic ES module loader. */

import { api, type FilePayload, type PluginInfo } from "./api";

export type InspectorTab = "properties" | "source";

export interface StudioInspectorHost {
  readonly container: HTMLElement;
  setAvailable: (available: boolean) => void;
  setOpen: (open: boolean) => void;
  setTab: (tab: InspectorTab) => void;
  setTitle: (title: string) => void;
  setSourcePath: (path: string | null) => void;
  isOpen: () => boolean;
  activeTab: () => InspectorTab;
  onChange: (cb: (state: { open: boolean; tab: InspectorTab }) => void) => () => void;
}

export interface StudioHost {
  pluginId: string;
  filePath?: string;
  viewId?: string;
  panelId?: string;
  inspector?: StudioInspectorHost;
  getSettings: <T = Record<string, unknown>>() => T;
  onSettingsChange: (cb: (settings: Record<string, unknown>) => void) => () => void;
  readFile: (path: string) => Promise<FilePayload>;
  writeFile: (path: string, content: string, expectedMtime?: number) => Promise<{ path: string; size: number; mtime: number }>;
  deleteFile: (path: string) => Promise<void>;
  listFiles: (includeHidden?: boolean) => Promise<string[]>;
  watch: (pattern: string, callback: (event: { path: string; change: string }) => void) => () => void;
  callAction: <T = unknown>(actionName: string, payload?: Record<string, unknown>) => Promise<T>;
  openFile: (path: string) => void;
  openView: (viewId: string, title?: string) => void;
  sendToChat: (prompt: string) => Promise<void>;
}

export interface StudioPluginModule {
  mount: (container: HTMLElement, host: StudioHost) => void | (() => void) | Promise<void | (() => void)>;
}

/** Simple glob matcher supporting `*`, `**`, and `?`. */
export function matchGlob(pattern: string, path: string): boolean {
  const normalizedPattern = pattern.replace(/^\/+/, "");
  const normalizedPath = path.replace(/^\/+/, "");
  const escaped = normalizedPattern
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*\*\//g, "__GLOBSTAR_SLASH__")
    .replace(/\*\*/g, "__GLOBSTAR__")
    .replace(/\*/g, "[^/]*")
    .replace(/\?/g, "[^/]")
    .replace(/__GLOBSTAR_SLASH__/g, "(?:.*/)?")
    .replace(/__GLOBSTAR__/g, ".*");
  const regex = new RegExp(`^${escaped}$`);
  return regex.test(normalizedPath);
}

function extractJsonTypeMarkers(content?: string): string[] {
  if (!content) return [];
  const trimmed = content.trimStart();
  if (!trimmed.startsWith("{")) return [];
  try {
    const parsed = JSON.parse(trimmed) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") return [];
    const markers: string[] = [];
    for (const key of ["type", "schema", "$schema"]) {
      const val = parsed[key];
      if (typeof val === "string" && val.trim()) {
        markers.push(val.trim());
      }
    }
    return markers;
  } catch {
    return [];
  }
}

export function findMatchingPlugin(
  plugins: PluginInfo[],
  filePath: string,
  content?: string
): PluginInfo | null {
  let cachedMarkers: string[] | null = null;
  for (const plugin of plugins) {
    if (!plugin.enabled || !plugin.entryUrl) continue;
    const hasFileMatchers = plugin.fileMatchers.length > 0;
    const hasJsonMatchers = (plugin.jsonTypeMatchers?.length ?? 0) > 0;
    if (!hasFileMatchers && !hasJsonMatchers) continue;

    if (hasFileMatchers) {
      const pathMatched = plugin.fileMatchers.some((pattern) => matchGlob(pattern, filePath));
      if (!pathMatched) continue;
    }

    if (hasJsonMatchers) {
      if (cachedMarkers === null) {
        cachedMarkers = extractJsonTypeMarkers(content);
      }
      if (cachedMarkers.length === 0) continue;
      const typeMatched = plugin.jsonTypeMatchers.some((pattern) =>
        cachedMarkers!.some((marker) => matchGlob(pattern, marker))
      );
      if (!typeMatched) continue;
    }

    return plugin;
  }
  return null;
}

export async function loadPluginModule(entryUrl: string): Promise<StudioPluginModule> {
  const mod = (await import(/* @vite-ignore */ entryUrl)) as Partial<StudioPluginModule>;
  if (typeof mod.mount !== "function") {
    throw new Error(`Plugin module '${entryUrl}' does not export a mount(container, host) function.`);
  }
  return mod as StudioPluginModule;
}

export function createStudioHost(params: {
  pluginId: string;
  filePath?: string;
  viewId?: string;
  panelId?: string;
  inspector?: StudioInspectorHost;
  getSettings: () => Record<string, unknown>;
  subscribeSettings: (cb: (settings: Record<string, unknown>) => void) => () => void;
  subscribeFiles: (cb: (event: { path: string; change: string }) => void) => () => void;
  openFile: (path: string) => void;
  openView: (viewId: string, title?: string) => void;
  sendToChat: (prompt: string) => Promise<void>;
}): StudioHost {
  return {
    pluginId: params.pluginId,
    filePath: params.filePath,
    viewId: params.viewId,
    panelId: params.panelId,
    inspector: params.inspector,
    getSettings: <T = Record<string, unknown>>() => params.getSettings() as T,
    onSettingsChange: params.subscribeSettings,
    readFile: (path) => api.readFile(path),
    writeFile: (path, content, expectedMtime) => api.writeFile(path, content, expectedMtime),
    deleteFile: async (path) => {
      await api.deleteEntry(path);
    },
    listFiles: async (includeHidden = false) => (await api.listFiles(includeHidden)).files,
    watch: (pattern, callback) =>
      params.subscribeFiles((ev) => {
        if (matchGlob(pattern, ev.path)) {
          callback(ev);
        }
      }),
    callAction: async <T = unknown>(actionName: string, payload: Record<string, unknown> = {}) => {
      const resp = await api.callPluginAction<T>(params.pluginId, actionName, payload);
      return resp.result;
    },
    openFile: params.openFile,
    openView: params.openView,
    sendToChat: params.sendToChat,
  };
}

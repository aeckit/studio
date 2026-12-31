/** Framework-agnostic Plugin Host SDK and dynamic ES module loader. */

import { api, type FilePayload, type PluginInfo } from "./api";

export interface StudioHost {
  pluginId: string;
  filePath?: string;
  viewId?: string;
  panelId?: string;
  readFile: (path: string) => Promise<FilePayload>;
  writeFile: (path: string, content: string, expectedMtime?: number) => Promise<{ path: string; size: number; mtime: number }>;
  listFiles: (includeHidden?: boolean) => Promise<string[]>;
  watch: (pattern: string, callback: (event: { path: string; change: string }) => void) => () => void;
  callAction: <T = unknown>(actionName: string, payload?: Record<string, unknown>) => Promise<T>;
  openFile: (path: string) => void;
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
    .replace(/\*\*\//g, "(?:.*/)?")
    .replace(/\*\*/g, ".*")
    .replace(/\*/g, "[^/]*")
    .replace(/\?/g, "[^/]");
  const regex = new RegExp(`^${escaped}$`);
  return regex.test(normalizedPath);
}

export function findMatchingPlugin(plugins: PluginInfo[], filePath: string): PluginInfo | null {
  for (const plugin of plugins) {
    if (!plugin.enabled || !plugin.entryUrl) continue;
    for (const pattern of plugin.fileMatchers) {
      if (matchGlob(pattern, filePath)) {
        return plugin;
      }
    }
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
  subscribeFiles: (cb: (event: { path: string; change: string }) => void) => () => void;
  openFile: (path: string) => void;
  sendToChat: (prompt: string) => Promise<void>;
}): StudioHost {
  return {
    pluginId: params.pluginId,
    filePath: params.filePath,
    viewId: params.viewId,
    panelId: params.panelId,
    readFile: (path) => api.readFile(path),
    writeFile: (path, content, expectedMtime) => api.writeFile(path, content, expectedMtime),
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
    sendToChat: params.sendToChat,
  };
}

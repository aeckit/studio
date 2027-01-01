/** Reactive SolidJS store for aeckit/studio state. */

import { createMemo, createSignal } from "solid-js";
import {
  api,
  connectEventSocket,
  type AgentStatus,
  type ChatSession,
  type FilePayload,
  type PluginInfo,
  type StudioWsEvent,
  type TreeNode,
  type WorkspaceInfo,
} from "./api";
import { findMatchingPlugin, type InspectorTab } from "./pluginHost";

export type LeftMode = "chat" | "files" | "plugins" | `plugin:${string}:${string}`;
export type TabViewMode = "visual" | "code";
export type ThemeMode = "light" | "dark";

const THEME_STORAGE_KEY = "aeckit-studio-theme";

function loadInitialTheme(): ThemeMode {
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === "light" || saved === "dark") return saved;
  } catch {
    // ignore
  }
  return "light";
}

function applyThemeToDocument(theme: ThemeMode): void {
  document.documentElement.setAttribute("data-theme", theme);
}

export interface FileTab {
  id: string;
  kind: "file";
  path: string;
  title: string;
  content: string;
  savedContent: string;
  encoding: "utf-8" | "base64";
  isBinary: boolean;
  mimeType: string;
  mtime: number;
  dirty: boolean;
  externalConflict: boolean;
  viewMode: TabViewMode;
  loading: boolean;
  error: string | null;
}

export interface PluginViewTab {
  id: string;
  kind: "plugin-view";
  pluginId: string;
  viewId: string;
  title: string;
}

export type StudioTab = FileTab | PluginViewTab;

const IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp", ".ico", ".bmp"]);

export function isSvgPath(path: string): boolean {
  return path.toLowerCase().endsWith(".svg");
}

export function isImagePath(path: string): boolean {
  const idx = path.lastIndexOf(".");
  if (idx < 0) return false;
  return IMAGE_EXTS.has(path.slice(idx).toLowerCase());
}

export function createStudioStore() {
  const [workspace, setWorkspace] = createSignal<WorkspaceInfo | null>(null);
  const [wsConnected, setWsConnected] = createSignal(false);
  const [theme, setTheme] = createSignal<ThemeMode>(loadInitialTheme());

  const toggleTheme = () => {
    const next: ThemeMode = theme() === "light" ? "dark" : "light";
    setTheme(next);
    applyThemeToDocument(next);
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // ignore
    }
  };

  const [leftMode, setLeftMode] = createSignal<LeftMode>("chat");
  const [leftCollapsed, setLeftCollapsed] = createSignal(false);
  const [leftWidth, setLeftWidth] = createSignal(360);

  // Right Inspector Pane (collapsed by default; plugins can opt in via settings/host.inspector)
  const [inspectorOpen, setInspectorOpenRaw] = createSignal(false);
  const [inspectorTab, setInspectorTabRaw] = createSignal<InspectorTab>("properties");
  const [inspectorWidth, setInspectorWidth] = createSignal(340);
  const [inspectorAvailable, setInspectorAvailable] = createSignal(false);
  const [inspectorTitle, setInspectorTitle] = createSignal("Properties");
  const [inspectorSourcePath, setInspectorSourcePath] = createSignal<string | null>(null);

  const inspectorListeners = new Set<(state: { open: boolean; tab: InspectorTab }) => void>();
  const notifyInspector = (open: boolean, tab: InspectorTab) => {
    for (const cb of inspectorListeners) {
      cb({ open, tab });
    }
  };
  const setInspectorOpen = (open: boolean) => {
    setInspectorOpenRaw(open);
    notifyInspector(open, inspectorTab());
  };
  const setInspectorTab = (tab: InspectorTab) => {
    setInspectorTabRaw(tab);
    notifyInspector(inspectorOpen(), tab);
  };
  const subscribeInspector = (cb: (state: { open: boolean; tab: InspectorTab }) => void) => {
    inspectorListeners.add(cb);
    return () => {
      inspectorListeners.delete(cb);
    };
  };

  const [tree, setTree] = createSignal<TreeNode[]>([]);
  const [allFiles, setAllFiles] = createSignal<string[]>([]);
  const [includeHidden, setIncludeHidden] = createSignal(false);

  const [tabs, setTabs] = createSignal<StudioTab[]>([]);
  const [activeTabId, setActiveTabId] = createSignal<string | null>(null);

  const [plugins, setPlugins] = createSignal<PluginInfo[]>([]);

  const [agentAvailable, setAgentAvailable] = createSignal(true);
  const [sessions, setSessions] = createSignal<ChatSession[]>([]);
  const [activeSessionId, setActiveSessionIdRaw] = createSignal<string>("");
  const [unreadSessionIds, setUnreadSessionIds] = createSignal<string[]>([]);
  const [agentApprovalMode, setAgentApprovalMode] = createSignal("auto_edit");

  const markSessionRead = (sessionId: string) => {
    setUnreadSessionIds((prev) => prev.filter((id) => id !== sessionId));
  };

  const setActiveSessionId = (sessionId: string) => {
    setActiveSessionIdRaw(sessionId);
    markSessionRead(sessionId);
  };

  const setLeftModeWithRead = (mode: LeftMode) => {
    setLeftMode(mode);
    if (mode === "chat" && activeSessionId()) {
      markSessionRead(activeSessionId());
    }
  };

  const activeSession = createMemo<ChatSession | null>(() => {
    const list = sessions();
    return list.find((s) => s.id === activeSessionId()) ?? list[0] ?? null;
  });

  const isWaitingForUser = (session: ChatSession): boolean => {
    if (session.running || session.messages.length === 0) return false;
    const last = session.messages[session.messages.length - 1];
    return last.role === "assistant" && last.status !== "streaming";
  };

  const waitingSessions = createMemo<ChatSession[]>(() => {
    const unread = new Set(unreadSessionIds());
    const currentId = activeSessionId();
    return sessions()
      .filter((s) => s.id !== currentId && isWaitingForUser(s))
      .sort((a, b) => {
        const aUnread = unread.has(a.id) ? 1 : 0;
        const bUnread = unread.has(b.id) ? 1 : 0;
        if (aUnread !== bUnread) return bUnread - aUnread;
        return (b.updatedAt ?? 0) - (a.updatedAt ?? 0);
      })
      .slice(0, 5);
  });

  const agentRunning = createMemo(() => Boolean(activeSession()?.running));
  const anyAgentRunning = createMemo(() => sessions().some((s) => s.running));
  const agentSessionId = createMemo(() => activeSession()?.geminiSessionId ?? null);
  const messages = createMemo(() => activeSession()?.messages ?? []);
  const terminalLines = createMemo(() => activeSession()?.terminal ?? []);

  const [quickOpenVisible, setQuickOpenVisible] = createSignal(false);

  // Subscribers for plugin `host.watch` and `host.onSettingsChange`
  const fileListeners = new Set<(event: { path: string; change: string }) => void>();
  const settingsListeners = new Map<string, Set<(settings: Record<string, unknown>) => void>>();

  const subscribeFiles = (cb: (event: { path: string; change: string }) => void) => {
    fileListeners.add(cb);
    return () => {
      fileListeners.delete(cb);
    };
  };

  const subscribePluginSettings = (
    pluginId: string,
    cb: (settings: Record<string, unknown>) => void
  ) => {
    let set = settingsListeners.get(pluginId);
    if (!set) {
      set = new Set();
      settingsListeners.set(pluginId, set);
    }
    set.add(cb);
    return () => {
      set?.delete(cb);
    };
  };

  const notifyPluginSettings = (list: PluginInfo[]) => {
    for (const plugin of list) {
      const listeners = settingsListeners.get(plugin.id);
      if (!listeners) continue;
      for (const cb of listeners) {
        cb(plugin.settings ?? {});
      }
    }
  };

  const refreshWorkspace = async () => {
    const info = await api.getWorkspace();
    setWorkspace(info);
  };

  const refreshTree = async (hidden = includeHidden()) => {
    const [treeResp, filesResp] = await Promise.all([
      api.getTree(hidden),
      api.listFiles(hidden),
    ]);
    setTree(treeResp.tree);
    setAllFiles(filesResp.files);
    setWorkspace((prev) => (prev ? { ...prev, git: treeResp.git } : prev));
  };

  const refreshPlugins = async () => {
    const resp = await api.listPlugins();
    setPlugins(resp.plugins);
    notifyPluginSettings(resp.plugins);
  };

  const refreshAgent = async () => {
    const status: AgentStatus = await api.getAgentStatus();
    setAgentAvailable(status.available);
    setSessions(status.sessions);
    setActiveSessionId(status.activeSessionId);
  };

  const defaultViewModeFor = (path: string, content?: string): TabViewMode => {
    if (isSvgPath(path) || isImagePath(path)) return "visual";
    if (findMatchingPlugin(plugins(), path, content)) return "visual";
    return "code";
  };

  const applyFilePayload = (tabId: string, payload: FilePayload, setInitialMode = false) => {
    setTabs((prev) =>
      prev.map((tab) => {
        if (tab.id !== tabId || tab.kind !== "file") return tab;
        return {
          ...tab,
          content: payload.content,
          savedContent: payload.content,
          encoding: payload.encoding,
          isBinary: payload.isBinary,
          mimeType: payload.mimeType,
          mtime: payload.mtime,
          viewMode: setInitialMode
            ? defaultViewModeFor(tab.path, payload.content)
            : tab.viewMode,
          dirty: false,
          externalConflict: false,
          loading: false,
          error: null,
        };
      })
    );
  };

  const openFile = async (path: string) => {
    const tabId = `file:${path}`;
    const existing = tabs().find((t) => t.id === tabId);
    if (existing) {
      setActiveTabId(tabId);
      return;
    }

    const title = path.split("/").pop() || path;
    const newTab: FileTab = {
      id: tabId,
      kind: "file",
      path,
      title,
      content: "",
      savedContent: "",
      encoding: "utf-8",
      isBinary: false,
      mimeType: "text/plain",
      mtime: 0,
      dirty: false,
      externalConflict: false,
      viewMode: defaultViewModeFor(path),
      loading: true,
      error: null,
    };

    setTabs((prev) => [...prev, newTab]);
    setActiveTabId(tabId);

    try {
      const payload = await api.readFile(path);
      applyFilePayload(tabId, payload, true);
    } catch (err) {
      setTabs((prev) =>
        prev.map((tab) =>
          tab.id === tabId && tab.kind === "file"
            ? {
                ...tab,
                loading: false,
                error: err instanceof Error ? err.message : String(err),
              }
            : tab
        )
      );
    }
  };

  const openPluginView = (pluginId: string, viewId: string, title: string) => {
    const tabId = `plugin:${pluginId}:${viewId}`;
    const existing = tabs().find((t) => t.id === tabId);
    if (existing) {
      setActiveTabId(tabId);
      return;
    }
    const newTab: PluginViewTab = {
      id: tabId,
      kind: "plugin-view",
      pluginId,
      viewId,
      title,
    };
    setTabs((prev) => [...prev, newTab]);
    setActiveTabId(tabId);
  };

  const closeTab = (tabId: string) => {
    const current = tabs();
    const idx = current.findIndex((t) => t.id === tabId);
    if (idx < 0) return;
    const next = current.filter((t) => t.id !== tabId);
    setTabs(next);
    if (activeTabId() === tabId) {
      const fallback = next[Math.min(idx, next.length - 1)] ?? null;
      setActiveTabId(fallback ? fallback.id : null);
    }
  };

  const updateTabContent = (tabId: string, content: string) => {
    setTabs((prev) =>
      prev.map((tab) => {
        if (tab.id !== tabId || tab.kind !== "file") return tab;
        return {
          ...tab,
          content,
          dirty: content !== tab.savedContent,
        };
      })
    );
  };

  const setTabViewMode = (tabId: string, mode: TabViewMode) => {
    setTabs((prev) =>
      prev.map((tab) =>
        tab.id === tabId && tab.kind === "file" ? { ...tab, viewMode: mode } : tab
      )
    );
  };

  const reloadFileTab = async (tabId: string) => {
    const target = tabs().find((t) => t.id === tabId);
    if (!target || target.kind !== "file") return;
    try {
      const payload = await api.readFile(target.path);
      applyFilePayload(tabId, payload);
    } catch {
      // ignore if deleted
    }
  };

  const dismissConflict = (tabId: string) => {
    setTabs((prev) =>
      prev.map((tab) =>
        tab.id === tabId && tab.kind === "file"
          ? { ...tab, externalConflict: false }
          : tab
      )
    );
  };

  const saveFileTab = async (tabId: string, force = false) => {
    const target = tabs().find((t) => t.id === tabId);
    if (!target || target.kind !== "file" || target.isBinary) return;

    try {
      const resp = await api.writeFile(
        target.path,
        target.content,
        force ? undefined : target.mtime || undefined
      );
      setTabs((prev) =>
        prev.map((tab) =>
          tab.id === tabId && tab.kind === "file"
            ? {
                ...tab,
                savedContent: tab.content,
                mtime: resp.mtime,
                dirty: false,
                externalConflict: false,
                error: null,
              }
            : tab
        )
      );
      await refreshTree();
    } catch (err) {
      const status = (err as Error & { status?: number }).status;
      if (status === 409) {
        setTabs((prev) =>
          prev.map((tab) =>
            tab.id === tabId && tab.kind === "file"
              ? { ...tab, externalConflict: true }
              : tab
          )
        );
      } else {
        setTabs((prev) =>
          prev.map((tab) =>
            tab.id === tabId && tab.kind === "file"
              ? {
                  ...tab,
                  error: err instanceof Error ? err.message : String(err),
                }
              : tab
          )
        );
      }
    }
  };

  const toggleIncludeHidden = async () => {
    const next = !includeHidden();
    setIncludeHidden(next);
    await refreshTree(next);
  };

  const createEntry = async (path: string, kind: "file" | "directory") => {
    await api.createEntry(path, kind);
    await refreshTree();
    if (kind === "file") {
      await openFile(path);
    }
  };

  const renameEntry = async (oldPath: string, newPath: string) => {
    await api.renameEntry(oldPath, newPath);
    const oldTabId = `file:${oldPath}`;
    const newTabId = `file:${newPath}`;
    setTabs((prev) =>
      prev.map((tab) =>
        tab.id === oldTabId && tab.kind === "file"
          ? {
              ...tab,
              id: newTabId,
              path: newPath,
              title: newPath.split("/").pop() || newPath,
            }
          : tab
      )
    );
    if (activeTabId() === oldTabId) setActiveTabId(newTabId);
    await refreshTree();
  };

  const deleteEntry = async (path: string) => {
    await api.deleteEntry(path);
    closeTab(`file:${path}`);
    await refreshTree();
  };

  const togglePlugin = async (pluginId: string, enabled: boolean) => {
    const resp = await api.setPluginEnabled(pluginId, enabled);
    setPlugins(resp.plugins);
    notifyPluginSettings(resp.plugins);
    // Close any plugin-view tabs or active left panel belonging to disabled plugins
    if (!enabled) {
      if (leftMode().startsWith(`plugin:${pluginId}:`)) {
        setLeftMode("plugins");
      }
      for (const tab of tabs()) {
        if (tab.kind === "plugin-view" && tab.pluginId === pluginId) {
          closeTab(tab.id);
        }
      }
    }
  };

  const updatePluginSettings = async (pluginId: string, patch: Record<string, unknown>) => {
    const resp = await api.setPluginSettings(pluginId, patch);
    setPlugins(resp.plugins);
    notifyPluginSettings(resp.plugins);
  };

  const installPlugin = async (params: {
    source: string;
    symlink?: boolean;
    force?: boolean;
    enable?: boolean;
  }) => {
    const resp = await api.installPlugin(params);
    setPlugins(resp.plugins);
    notifyPluginSettings(resp.plugins);
    return resp.installed;
  };

  const removePlugin = async (pluginId: string) => {
    const resp = await api.removePlugin(pluginId);
    setPlugins(resp.plugins);
    notifyPluginSettings(resp.plugins);
    if (leftMode().startsWith(`plugin:${pluginId}:`)) {
      setLeftMode("plugins");
    }
    for (const tab of tabs()) {
      if (tab.kind === "plugin-view" && tab.pluginId === pluginId) {
        closeTab(tab.id);
      }
    }
  };

  const getPluginSettings = (pluginId: string): Record<string, unknown> => {
    return plugins().find((p) => p.id === pluginId)?.settings ?? {};
  };

  const createChatSession = async () => {
    const created = await api.createAgentSession();
    setSessions((prev) => (prev.some((s) => s.id === created.id) ? prev : [...prev, created]));
    setActiveSessionId(created.id);
    setLeftCollapsed(false);
    setLeftMode("chat");
  };

  const deleteChatSession = async (sessionId: string) => {
    const status = await api.deleteAgentSession(sessionId);
    setSessions(status.sessions);
    setActiveSessionId(status.activeSessionId);
  };

  const sendPrompt = async (prompt: string) => {
    setLeftCollapsed(false);
    setLeftMode("chat");
    const sid = activeSession()?.id ?? activeSessionId();
    await api.sendAgentPrompt(prompt, sid, agentApprovalMode());
  };

  const stopAgent = async () => {
    const sid = activeSession()?.id;
    await api.stopAgent(sid);
  };

  const resetAgent = async () => {
    const sid = activeSession()?.id;
    await api.resetAgent(sid);
  };

  const handleWsEvent = (event: StudioWsEvent) => {
    switch (event.type) {
      case "workspace.files_changed": {
        void refreshTree();
        if (event.changes.some((c) => c.path === ".aeckit")) {
          void refreshWorkspace();
        }
        for (const ch of event.changes) {
          for (const listener of fileListeners) {
            listener(ch);
          }
          const tabId = `file:${ch.path}`;
          const openTab = tabs().find((t) => t.id === tabId);
          if (openTab && openTab.kind === "file") {
            if (ch.change === "deleted") {
              setTabs((prev) =>
                prev.map((t) =>
                  t.id === tabId && t.kind === "file"
                    ? { ...t, error: "File was deleted on disk." }
                    : t
                )
              );
            } else if (event.origin !== "api") {
              if (openTab.dirty) {
                setTabs((prev) =>
                  prev.map((t) =>
                    t.id === tabId && t.kind === "file"
                      ? { ...t, externalConflict: true }
                      : t
                  )
                );
              } else {
                void reloadFileTab(tabId);
              }
            }
          }
        }
        break;
      }

      case "agent.session_created":
        setSessions((prev) =>
          prev.some((s) => s.id === event.session.id) ? prev : [...prev, event.session]
        );
        break;

      case "agent.sessions_sync":
        setSessions(event.sessions);
        if (!event.sessions.some((s) => s.id === activeSessionId())) {
          setActiveSessionId(event.activeSessionId);
        }
        break;

      case "agent.message_added":
        setSessions((prev) =>
          prev.map((s) => {
            if (s.id !== event.sessionId) return s;
            const exists = s.messages.some((m) => m.id === event.message.id);
            return {
              ...s,
              title: event.title ?? s.title,
              messages: exists ? s.messages : [...s.messages, event.message],
            };
          })
        );
        break;

      case "agent.delta":
        setSessions((prev) =>
          prev.map((s) =>
            s.id !== event.sessionId
              ? s
              : {
                  ...s,
                  messages: s.messages.map((m) =>
                    m.id === event.messageId ? { ...m, content: event.content } : m
                  ),
                }
          )
        );
        break;

      case "agent.message_updated":
        setSessions((prev) =>
          prev.map((s) =>
            s.id !== event.sessionId
              ? s
              : {
                  ...s,
                  messages: s.messages.map((m) =>
                    m.id === event.message.id ? event.message : m
                  ),
                }
          )
        );
        break;

      case "agent.terminal":
        setSessions((prev) =>
          prev.map((s) =>
            s.id !== event.sessionId
              ? s
              : { ...s, terminal: [...s.terminal.slice(-499), event.entry] }
          )
        );
        break;

      case "agent.status": {
        const prevSession = sessions().find((s) => s.id === event.sessionId);
        const justFinished = Boolean(prevSession?.running && !event.running);
        setSessions((prev) =>
          prev.map((s) =>
            s.id !== event.sessionId
              ? s
              : {
                  ...s,
                  running: event.running,
                  geminiSessionId: event.geminiSessionId,
                  updatedAt: event.updatedAt ?? s.updatedAt,
                }
          )
        );
        if (
          justFinished &&
          (event.sessionId !== activeSessionId() || leftMode() !== "chat" || leftCollapsed())
        ) {
          setUnreadSessionIds((prev) =>
            prev.includes(event.sessionId) ? prev : [...prev, event.sessionId]
          );
        }
        break;
      }

      case "agent.reset":
        setSessions((prev) =>
          prev.map((s) =>
            s.id !== event.sessionId
              ? s
              : {
                  ...s,
                  running: false,
                  geminiSessionId: null,
                  messages: [],
                  terminal: [],
                }
          )
        );
        break;

      case "plugins.updated":
        void refreshPlugins();
        break;
    }
  };

  const openPopout = (params: Record<string, string>, width = 960, height = 740) => {
    const query = new URLSearchParams(params);
    const url = `${window.location.origin}/?${query.toString()}`;
    window.open(url, "_blank", `popup=yes,width=${width},height=${height}`);
  };

  let disconnectSocket: (() => void) | null = null;
  let onStorageListener: ((e: StorageEvent) => void) | null = null;

  const init = async () => {
    applyThemeToDocument(theme());
    onStorageListener = (e: StorageEvent) => {
      if (e.key === THEME_STORAGE_KEY && (e.newValue === "light" || e.newValue === "dark")) {
        setTheme(e.newValue);
        applyThemeToDocument(e.newValue);
      }
    };
    window.addEventListener("storage", onStorageListener);
    await Promise.all([
      refreshWorkspace(),
      refreshTree(),
      refreshPlugins(),
      refreshAgent(),
    ]);
    disconnectSocket = connectEventSocket(handleWsEvent, setWsConnected);
  };

  const dispose = () => {
    disconnectSocket?.();
    if (onStorageListener) {
      window.removeEventListener("storage", onStorageListener);
    }
  };

  return {
    workspace,
    wsConnected,
    theme,
    toggleTheme,
    leftMode,
    setLeftMode: setLeftModeWithRead,
    leftCollapsed,
    setLeftCollapsed,
    leftWidth,
    setLeftWidth,
    inspectorOpen,
    setInspectorOpen,
    inspectorTab,
    setInspectorTab,
    inspectorWidth,
    setInspectorWidth,
    inspectorAvailable,
    setInspectorAvailable,
    inspectorTitle,
    setInspectorTitle,
    inspectorSourcePath,
    setInspectorSourcePath,
    subscribeInspector,
    subscribePluginSettings,
    getPluginSettings,
    updatePluginSettings,
    tree,
    allFiles,
    includeHidden,
    toggleIncludeHidden,
    tabs,
    activeTabId,
    setActiveTabId,
    plugins,
    agentAvailable,
    agentRunning,
    anyAgentRunning,
    agentSessionId,
    sessions,
    activeSessionId,
    setActiveSessionId,
    activeSession,
    waitingSessions,
    unreadSessionIds,
    isWaitingForUser,
    createChatSession,
    deleteChatSession,
    agentApprovalMode,
    setAgentApprovalMode,
    messages,
    terminalLines,
    quickOpenVisible,
    setQuickOpenVisible,
    subscribeFiles,
    init,
    dispose,
    refreshTree,
    refreshPlugins,
    openFile,
    openPluginView,
    closeTab,
    updateTabContent,
    setTabViewMode,
    saveFileTab,
    reloadFileTab,
    dismissConflict,
    createEntry,
    renameEntry,
    deleteEntry,
    togglePlugin,
    installPlugin,
    removePlugin,
    sendPrompt,
    stopAgent,
    resetAgent,
    openPopout,
  };
}

export type StudioStore = ReturnType<typeof createStudioStore>;

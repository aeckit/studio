/** Typed REST & WebSocket client for the aeckit/studio backend. */

export interface GitInfo {
  isRepo: boolean;
  branch: string | null;
  files: Record<string, string>;
}

export interface ActiveProjectInfo {
  company: string | null;
  project: string | null;
}

export interface WorkspaceInfo {
  name: string;
  root: string;
  project: ActiveProjectInfo | null;
  git: GitInfo;
  venv: string | null;
}

export interface TreeNode {
  name: string;
  path: string;
  kind: "file" | "directory";
  gitStatus?: string | null;
  children?: TreeNode[];
}

export interface FilePayload {
  path: string;
  name: string;
  content: string;
  encoding: "utf-8" | "base64";
  isBinary: boolean;
  mimeType: string;
  size: number;
  mtime: number;
}

export interface AgentToolCall {
  id: string;
  name: string;
  parameters: Record<string, unknown>;
  status: string;
  output: string | null;
}

export interface AgentMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  tools?: AgentToolCall[];
  status?: "streaming" | "done" | "error" | "stopped";
  ts: number;
}

export interface TerminalEntry {
  id: string;
  ts: number;
  stream: "cmd" | "stdout" | "stderr" | "system";
  text: string;
}

export interface ChatSession {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  geminiSessionId: string | null;
  approvalMode: string;
  model: string | null;
  running: boolean;
  messages: AgentMessage[];
  terminal: TerminalEntry[];
}

export interface AgentStatus {
  backend: string;
  available: boolean;
  binaryPath: string | null;
  activeSessionId: string;
  running: boolean;
  sessions: ChatSession[];
}

export interface PluginViewSpec {
  id: string;
  title: string;
  description?: string | null;
}

export interface PluginFieldSpec {
  name: string;
  label: string;
  type: "text" | "number" | "select" | "boolean";
  default?: unknown;
  placeholder?: string | null;
  options: string[];
  required: boolean;
}

export interface PluginCommandSpec {
  id: string;
  label: string;
  action: string;
  description?: string | null;
  style: "default" | "primary" | "danger";
  fields: PluginFieldSpec[];
}

export interface PluginSectionSpec {
  title: string;
  commands: PluginCommandSpec[];
}

export interface PluginLeftPanelSpec {
  id: string;
  title: string;
  icon: string;
  kind: "declarative" | "custom";
  sections: PluginSectionSpec[];
}

export interface PluginInfo {
  id: string;
  name: string;
  version: string;
  description: string;
  entryUrl: string | null;
  fileMatchers: string[];
  jsonTypeMatchers: string[];
  views: PluginViewSpec[];
  leftPanels: PluginLeftPanelSpec[];
  settingsSchema: PluginFieldSpec[];
  settings: Record<string, unknown>;
  skills: string[];
  hasActions: boolean;
  source: string;
  enabled: boolean;
}

export type StudioWsEvent =
  | { type: "connected"; workspace: string }
  | {
      type: "workspace.files_changed";
      changes: Array<{ path: string; change: "created" | "modified" | "deleted" }>;
      origin?: string;
    }
  | { type: "agent.session_created"; session: ChatSession; activeSessionId: string }
  | { type: "agent.sessions_sync"; activeSessionId: string; sessions: ChatSession[] }
  | { type: "agent.message_added"; sessionId: string; title?: string; message: AgentMessage }
  | { type: "agent.message_updated"; sessionId: string; message: AgentMessage }
  | { type: "agent.delta"; sessionId: string; messageId: string; content: string }
  | { type: "agent.terminal"; sessionId: string; entry: TerminalEntry }
  | { type: "agent.status"; sessionId: string; running: boolean; geminiSessionId: string | null; updatedAt?: number }
  | { type: "agent.reset"; sessionId: string }
  | { type: "plugins.updated"; pluginId: string; enabled: boolean };

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const resp = await fetch(url, {
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
    ...init,
  });
  if (!resp.ok) {
    let detail = `HTTP ${resp.status}`;
    try {
      const data = await resp.json();
      detail =
        typeof data.detail === "string"
          ? data.detail
          : data.detail?.message ?? JSON.stringify(data.detail ?? data);
    } catch {
      // ignore
    }
    const err = new Error(detail) as Error & { status?: number };
    err.status = resp.status;
    throw err;
  }
  return (await resp.json()) as T;
}

export const api = {
  getWorkspace: () => requestJson<WorkspaceInfo>("/api/workspace"),

  getTree: (includeHidden = false) =>
    requestJson<{ tree: TreeNode[]; git: GitInfo }>(
      `/api/tree?include_hidden=${includeHidden ? "true" : "false"}`
    ),

  listFiles: (includeHidden = false) =>
    requestJson<{ files: string[] }>(
      `/api/files?include_hidden=${includeHidden ? "true" : "false"}`
    ),

  readFile: (path: string) =>
    requestJson<FilePayload>(`/api/file?path=${encodeURIComponent(path)}`),

  writeFile: (path: string, content: string, expectedMtime?: number) =>
    requestJson<{ path: string; size: number; mtime: number }>("/api/file", {
      method: "PUT",
      body: JSON.stringify({ path, content, expectedMtime }),
    }),

  createEntry: (path: string, kind: "file" | "directory", content = "") =>
    requestJson<{ path: string; kind: string }>("/api/entry", {
      method: "POST",
      body: JSON.stringify({ path, kind, content }),
    }),

  renameEntry: (oldPath: string, newPath: string) =>
    requestJson<{ oldPath: string; newPath: string; kind: string }>("/api/rename", {
      method: "POST",
      body: JSON.stringify({ oldPath, newPath }),
    }),

  deleteEntry: (path: string) =>
    requestJson<{ deleted: string }>(
      `/api/entry?path=${encodeURIComponent(path)}`,
      { method: "DELETE" }
    ),

  getAgentStatus: () => requestJson<AgentStatus>("/api/agent/status"),

  createAgentSession: (title?: string) =>
    requestJson<ChatSession>("/api/agent/sessions", {
      method: "POST",
      body: JSON.stringify({ title }),
    }),

  deleteAgentSession: (sessionId: string) =>
    requestJson<AgentStatus>(`/api/agent/sessions/${encodeURIComponent(sessionId)}`, {
      method: "DELETE",
    }),

  sendAgentPrompt: (prompt: string, sessionId: string, approvalMode: string) =>
    requestJson<{ sessionId: string; messageId: string; status: string }>("/api/agent/prompt", {
      method: "POST",
      body: JSON.stringify({ prompt, sessionId, approvalMode }),
    }),

  stopAgent: (sessionId?: string) =>
    requestJson<{ status: string }>("/api/agent/stop", {
      method: "POST",
      body: JSON.stringify({ sessionId }),
    }),

  resetAgent: (sessionId?: string) =>
    requestJson<{ status: string }>("/api/agent/reset", {
      method: "POST",
      body: JSON.stringify({ sessionId }),
    }),

  listPlugins: () =>
    requestJson<{ plugins: PluginInfo[]; configFile: string }>("/api/plugins"),

  setPluginEnabled: (pluginId: string, enabled: boolean) =>
    requestJson<{ plugins: PluginInfo[] }>(
      `/api/plugins/${encodeURIComponent(pluginId)}/enabled`,
      {
        method: "PUT",
        body: JSON.stringify({ enabled }),
      }
    ),

  setPluginSettings: (pluginId: string, settings: Record<string, unknown>) =>
    requestJson<{ settings: Record<string, unknown>; plugins: PluginInfo[] }>(
      `/api/plugins/${encodeURIComponent(pluginId)}/settings`,
      {
        method: "PUT",
        body: JSON.stringify({ settings }),
      }
    ),

  installPlugin: (params: {
    source: string;
    symlink?: boolean;
    force?: boolean;
    enable?: boolean;
  }) =>
    requestJson<{ installed: Record<string, unknown>; plugins: PluginInfo[] }>(
      "/api/plugins/install",
      {
        method: "POST",
        body: JSON.stringify(params),
      }
    ),

  removePlugin: (pluginId: string) =>
    requestJson<{ removed: Record<string, unknown>; plugins: PluginInfo[] }>(
      `/api/plugins/${encodeURIComponent(pluginId)}`,
      {
        method: "DELETE",
      }
    ),

  callPluginAction: <T = unknown>(
    pluginId: string,
    actionName: string,
    payload: Record<string, unknown> = {}
  ) =>
    requestJson<{ ok: boolean; result: T }>(
      `/api/plugins/${encodeURIComponent(pluginId)}/actions/${encodeURIComponent(actionName)}`,
      {
        method: "POST",
        body: JSON.stringify({ payload }),
      }
    ),
};

export function connectEventSocket(
  onEvent: (event: StudioWsEvent) => void,
  onConnectionChange: (connected: boolean) => void
): () => void {
  let closed = false;
  let socket: WebSocket | null = null;
  let retryTimer: number | null = null;

  const connect = () => {
    if (closed) return;
    const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
    const url = `${proto}//${window.location.host}/ws`;
    socket = new WebSocket(url);

    socket.onopen = () => {
      onConnectionChange(true);
    };

    socket.onmessage = (msg) => {
      try {
        const parsed = JSON.parse(msg.data) as StudioWsEvent;
        onEvent(parsed);
      } catch {
        // ignore malformed frames
      }
    };

    socket.onclose = () => {
      onConnectionChange(false);
      if (!closed) {
        retryTimer = window.setTimeout(connect, 1500);
      }
    };
  };

  connect();

  return () => {
    closed = true;
    if (retryTimer !== null) window.clearTimeout(retryTimer);
    socket?.close();
  };
}

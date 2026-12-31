import { For, Match, Show, Switch, createEffect, createSignal } from "solid-js";
import type { StudioStore } from "../lib/store";
import {
  IconChat,
  IconList,
  IconPlus,
  IconPopout,
  IconSend,
  IconStop,
  IconTerminal,
  IconTrash,
} from "./Icons";

export function ChatPanel(props: { store: StudioStore; isPopout?: boolean }) {
  const [surface, setSurface] = createSignal<"chat" | "terminal" | "sessions">("chat");
  const [draft, setDraft] = createSignal("");
  const [error, setError] = createSignal<string | null>(null);

  let feedRef: HTMLDivElement | undefined;
  let termRef: HTMLDivElement | undefined;

  createEffect(() => {
    props.store.activeSessionId();
    props.store.messages();
    if (feedRef) {
      feedRef.scrollTop = feedRef.scrollHeight;
    }
  });

  createEffect(() => {
    props.store.activeSessionId();
    props.store.terminalLines();
    if (termRef) {
      termRef.scrollTop = termRef.scrollHeight;
    }
  });

  const handleSend = async () => {
    const text = draft().trim();
    if (!text || props.store.agentRunning()) return;
    setError(null);
    setDraft("");
    if (surface() === "sessions") setSurface("chat");
    try {
      await props.store.sendPrompt(text);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setDraft(text);
    }
  };

  const handleKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void handleSend();
    }
  };

  const handleNewSession = async () => {
    await props.store.createChatSession();
    setSurface("chat");
  };

  const selectSession = (sessionId: string) => {
    props.store.setActiveSessionId(sessionId);
    setSurface("chat");
  };

  return (
    <div class="left-body">
      <div class="panel-subbar">
        <button
          class="session-title-btn"
          title="Click to view all sessions"
          onClick={() => setSurface((s) => (s === "sessions" ? "chat" : "sessions"))}
        >
          <Show when={props.store.agentRunning()}>
            <span class="session-dot" />
          </Show>
          <span class="session-title-text">
            {props.store.activeSession()?.title ?? "Session 1"}
          </span>
        </button>

        <div style={{ display: "flex", gap: "4px", "align-items": "center", "flex-shrink": "0" }}>
          <Show when={props.store.agentRunning()}>
            <button
              class="btn btn-icon btn-danger"
              title="Stop active Gemini turn"
              aria-label="Stop"
              onClick={() => void props.store.stopAgent()}
            >
              <IconStop size={13} />
            </button>
          </Show>

          <button
            class="btn btn-icon"
            onClick={() => void handleNewSession()}
            title="New chat session"
            aria-label="New chat session"
          >
            <IconPlus size={14} />
          </button>

          <button
            class={`btn btn-icon ${surface() === "sessions" ? "btn-active" : ""}`}
            onClick={() => setSurface((s) => (s === "sessions" ? "chat" : "sessions"))}
            title={`All sessions (${props.store.sessions().length})`}
            aria-label="Toggle sessions list"
          >
            <IconList size={14} />
          </button>

          <Show when={!props.isPopout}>
            <button
              class="btn btn-icon"
              title="Pop out chat session to its own window"
              aria-label="Pop out chat session"
              onClick={() =>
                props.store.openPopout(
                  { popout: "chat", session: props.store.activeSessionId() },
                  480,
                  760
                )
              }
            >
              <IconPopout size={13} />
            </button>
          </Show>

          <div class="segmented" role="tablist" aria-label="Chat or Terminal view">
            <button
              class={surface() === "chat" ? "active" : ""}
              title="Chat view"
              aria-label="Chat view"
              onClick={() => setSurface("chat")}
            >
              <IconChat size={13} />
            </button>
            <button
              class={surface() === "terminal" ? "active" : ""}
              title="Inspect raw Gemini CLI terminal"
              aria-label="Terminal view"
              onClick={() => setSurface("terminal")}
            >
              <IconTerminal size={13} />
              <Show when={props.store.terminalLines().length > 0}>
                <span>{props.store.terminalLines().length}</span>
              </Show>
            </button>
          </div>
        </div>
      </div>

      <Show when={props.store.waitingSessions().length > 0 && surface() !== "sessions"}>
        <div class="waiting-chips-bar" aria-label="Sessions waiting for your turn">
          <span class="waiting-chips-label">YOUR TURN</span>
          <div class="waiting-chips-scroll">
            <For each={props.store.waitingSessions()}>
              {(session) => {
                const isUnread = () => props.store.unreadSessionIds().includes(session.id);
                return (
                  <button
                    class={`session-chip ${isUnread() ? "unread" : ""}`}
                    title={`Switch to '${session.title}' (waiting on your turn)`}
                    onClick={() => selectSession(session.id)}
                  >
                    <Show when={isUnread()}>
                      <span class="session-dot" />
                    </Show>
                    <span class="session-chip-text">{session.title}</span>
                  </button>
                );
              }}
            </For>
          </div>
        </div>
      </Show>

      <Show when={!props.store.agentAvailable()}>
        <div class="conflict-banner">
          <span>`gemini` CLI was not found on PATH. Install Gemini CLI to run chat sessions.</span>
        </div>
      </Show>

      <Show when={error()}>
        <div class="conflict-banner">
          <span>{error()}</span>
          <button class="btn" onClick={() => setError(null)}>
            Dismiss
          </button>
        </div>
      </Show>

      <Switch>
        {/* ---- Sessions List View ---- */}
        <Match when={surface() === "sessions"}>
          <div class="sessions-list">
            <div class="sessions-list-head">
              <span class="plugin-meta">
                {props.store.sessions().length}{" "}
                {props.store.sessions().length === 1 ? "session" : "sessions"}
              </span>
              <button class="btn" onClick={() => void handleNewSession()}>
                <IconPlus size={12} /> New Session
              </button>
            </div>

            <div class="sessions-scroll">
              <For each={props.store.sessions()}>
                {(session) => {
                  const isActive = () => session.id === props.store.activeSessionId();
                  return (
                    <div
                      class={`session-row ${isActive() ? "active" : ""}`}
                      onClick={() => selectSession(session.id)}
                    >
                      <div class="session-row-main">
                        <div class="session-row-title">
                          <Show when={session.running}>
                            <span class="session-dot" title="Running" />
                          </Show>
                          <span>{session.title}</span>
                        </div>
                        <div class="plugin-meta">
                          {session.messages.length}{" "}
                          {session.messages.length === 1 ? "msg" : "msgs"}
                          <Show when={session.running}> · running</Show>
                          <Show when={props.store.isWaitingForUser(session)}> · your turn</Show>
                          <Show when={session.geminiSessionId}>
                            {" "}· {session.geminiSessionId?.slice(0, 8)}
                          </Show>
                        </div>
                      </div>

                      <Show when={props.store.sessions().length > 1}>
                        <button
                          class="btn btn-icon-sm btn-ghost session-row-del"
                          title="Delete session"
                          aria-label={`Delete ${session.title}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            void props.store.deleteChatSession(session.id);
                          }}
                        >
                          <IconTrash size={12} />
                        </button>
                      </Show>
                    </div>
                  );
                }}
              </For>
            </div>
          </div>
        </Match>

        {/* ---- Raw Terminal View ---- */}
        <Match when={surface() === "terminal"}>
          <div class="terminal-view" ref={termRef}>
            <Show
              when={props.store.terminalLines().length > 0}
              fallback={
                <div class="term-line system">
                  [terminal ready — send a prompt in Chat to inspect live Gemini CLI output for{" "}
                  {props.store.activeSession()?.title ?? "this session"}]
                </div>
              }
            >
              <For each={props.store.terminalLines()}>
                {(entry) => <div class={`term-line ${entry.stream}`}>{entry.text}</div>}
              </For>
            </Show>
          </div>
        </Match>

        {/* ---- Active Chat Feed ---- */}
        <Match when={surface() === "chat"}>
          <div class="chat-feed" ref={feedRef}>
            <Show
              when={props.store.messages().length > 0}
              fallback={
                <div class="chat-empty">
                  <h4>Gemini CLI Workspace Session</h4>
                  <p>
                    Prompts run inside{" "}
                    <code>{props.store.workspace()?.name ?? "workspace"}</code> with live file
                    watching. Use <strong>+</strong> to start parallel sessions or the{" "}
                    <strong>Sessions</strong> icon to switch threads.
                  </p>
                </div>
              }
            >
              <For each={props.store.messages()}>
                {(msg) => (
                  <div class={`chat-msg ${msg.role}`}>
                    <div class="chat-msg-header">
                      <span>{msg.role === "user" ? "You" : "Gemini"}</span>
                      <Show when={msg.role === "assistant" && msg.status}>
                        <span>{msg.status}</span>
                      </Show>
                    </div>

                    <div class="chat-msg-body">
                      {msg.content || (msg.status === "streaming" ? "Thinking…" : "")}
                    </div>

                    <Show when={msg.tools && msg.tools.length > 0}>
                      <div class="tool-list">
                        <For each={msg.tools}>
                          {(tool) => (
                            <details class="tool-card">
                              <summary>
                                <span>{tool.name}</span>
                                <span>{tool.status}</span>
                              </summary>
                              <pre>{JSON.stringify(tool.parameters, null, 2)}</pre>
                              <Show when={tool.output}>
                                <pre>{tool.output}</pre>
                              </Show>
                            </details>
                          )}
                        </For>
                      </div>
                    </Show>
                  </div>
                )}
              </For>
            </Show>
          </div>
        </Match>
      </Switch>

      <div class="chat-composer">
        <textarea
          class="chat-textarea"
          placeholder="Ask Gemini to inspect or update files in this workspace… (Enter to send, Shift+Enter for newline)"
          value={draft()}
          onInput={(e) => setDraft(e.currentTarget.value)}
          onKeyDown={handleKeyDown}
          disabled={!props.store.agentAvailable()}
        />

        <div class="chat-composer-bar">
          <div style={{ display: "flex", "align-items": "center", gap: "6px" }}>
            <select
              class="select-compact"
              title="Gemini CLI approval mode"
              value={props.store.agentApprovalMode()}
              onChange={(e) => props.store.setAgentApprovalMode(e.currentTarget.value)}
            >
              <option value="auto_edit">mode: auto_edit</option>
              <option value="plan">mode: plan (read-only)</option>
              <option value="default">mode: default</option>
              <option value="yolo">mode: yolo</option>
            </select>

            <Show when={props.store.agentSessionId()}>
              <span class="plugin-meta" title={props.store.agentSessionId() ?? ""}>
                gemini:{props.store.agentSessionId()?.slice(0, 8)}
              </span>
            </Show>
          </div>

          <button
            class="btn btn-icon btn-primary"
            title={props.store.agentRunning() ? "Running…" : "Send prompt (Enter)"}
            aria-label="Send prompt"
            disabled={!draft().trim() || props.store.agentRunning() || !props.store.agentAvailable()}
            onClick={() => void handleSend()}
          >
            <IconSend size={14} />
          </button>
        </div>
      </div>
    </div>
  );
}

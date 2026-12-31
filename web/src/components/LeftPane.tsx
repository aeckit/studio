import { Match, Show, Switch } from "solid-js";
import type { StudioStore } from "../lib/store";
import { ChatPanel } from "./ChatPanel";
import { FileTree } from "./FileTree";
import { IconChat, IconFiles, IconPanelLeft, IconPlugins } from "./Icons";
import { PluginsPanel } from "./PluginsPanel";

export function LeftPane(props: { store: StudioStore }) {
  const enabledPluginsCount = () => props.store.plugins().filter((p) => p.enabled).length;

  const activeLabel = () => {
    const mode = props.store.leftMode();
    if (mode === "chat") return "Chat";
    if (mode === "files") return "Files";
    return "Plugins";
  };

  return (
    <aside
      class="left-pane"
      style={{ width: `${props.store.leftWidth()}px`, "flex-shrink": "0" }}
    >
      <nav class="activity-rail" aria-label="Left pane navigation">
        <button
          class={`rail-btn ${props.store.leftMode() === "chat" ? "active" : ""}`}
          title="Chat (Gemini CLI)"
          aria-label="Chat"
          onClick={() => props.store.setLeftMode("chat")}
        >
          <IconChat size={15} />
          <Show
            when={props.store.unreadSessionIds().length > 0}
            fallback={
              <Show when={props.store.anyAgentRunning()}>
                <span class="rail-running-dot" title="Agent running" />
              </Show>
            }
          >
            <span
              class="rail-badge"
              title={`${props.store.unreadSessionIds().length} session(s) waiting for your turn`}
            >
              {props.store.unreadSessionIds().length}
            </span>
          </Show>
        </button>

        <button
          class={`rail-btn ${props.store.leftMode() === "files" ? "active" : ""}`}
          title="Files"
          aria-label="Files"
          onClick={() => props.store.setLeftMode("files")}
        >
          <IconFiles size={15} />
        </button>

        <button
          class={`rail-btn ${props.store.leftMode() === "plugins" ? "active" : ""}`}
          title="Plugins"
          aria-label="Plugins"
          onClick={() => props.store.setLeftMode("plugins")}
        >
          <IconPlugins size={15} />
          <Show when={enabledPluginsCount() > 0}>
            <span class="rail-badge">{enabledPluginsCount()}</span>
          </Show>
        </button>

        <div class="rail-spacer" />

        <button
          class="rail-btn rail-btn-bottom"
          title="Hide left pane (Cmd+B)"
          aria-label="Hide left pane"
          onClick={() => props.store.setLeftCollapsed(true)}
        >
          <IconPanelLeft size={15} />
        </button>
      </nav>

      <div class="left-content">
        <div class="left-header">
          <span class="left-header-title">{activeLabel()}</span>
          <Show when={props.store.leftMode() === "chat"}>
            <span class="plugin-meta">
              {props.store.sessions().length}{" "}
              {props.store.sessions().length === 1 ? "session" : "sessions"}
            </span>
          </Show>
        </div>

        <Switch>
          <Match when={props.store.leftMode() === "chat"}>
            <ChatPanel store={props.store} />
          </Match>
          <Match when={props.store.leftMode() === "files"}>
            <FileTree store={props.store} />
          </Match>
          <Match when={props.store.leftMode() === "plugins"}>
            <PluginsPanel store={props.store} />
          </Match>
        </Switch>
      </div>
    </aside>
  );
}

import { For, Match, Show, Switch, createMemo } from "solid-js";
import type { PluginInfo, PluginLeftPanelSpec } from "../lib/api";
import type { LeftMode, StudioStore } from "../lib/store";
import { ChatPanel } from "./ChatPanel";
import { DeclarativePluginPanel } from "./DeclarativePluginPanel";
import { FileTree } from "./FileTree";
import {
  IconChat,
  IconFiles,
  IconPanelLeft,
  IconPlugins,
  PluginRailIcon,
} from "./Icons";
import { PluginCanvas } from "./PluginCanvas";
import { PluginsPanel } from "./PluginsPanel";

interface RegisteredLeftPanel {
  mode: LeftMode;
  plugin: PluginInfo;
  panel: PluginLeftPanelSpec;
}

export function LeftPane(props: { store: StudioStore }) {
  const enabledPluginsCount = () => props.store.plugins().filter((p) => p.enabled).length;

  const pluginLeftPanels = createMemo<RegisteredLeftPanel[]>(() => {
    const list: RegisteredLeftPanel[] = [];
    for (const plugin of props.store.plugins()) {
      if (!plugin.enabled) continue;
      for (const panel of plugin.leftPanels) {
        list.push({
          mode: `plugin:${plugin.id}:${panel.id}`,
          plugin,
          panel,
        });
      }
    }
    return list;
  });

  const activePluginPanel = createMemo<RegisteredLeftPanel | null>(() => {
    const mode = props.store.leftMode();
    return pluginLeftPanels().find((item) => item.mode === mode) ?? null;
  });

  const activeLabel = () => {
    const mode = props.store.leftMode();
    if (mode === "chat") return "Chat";
    if (mode === "files") return "Files";
    if (mode === "plugins") return "Plugins";
    return activePluginPanel()?.panel.title ?? "Plugin";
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

        <Show when={pluginLeftPanels().length > 0}>
          <div class="rail-divider" />
          <For each={pluginLeftPanels()}>
            {(entry) => (
              <button
                class={`rail-btn ${props.store.leftMode() === entry.mode ? "active" : ""}`}
                title={`${entry.plugin.name}: ${entry.panel.title}`}
                aria-label={entry.panel.title}
                onClick={() => props.store.setLeftMode(entry.mode)}
              >
                <PluginRailIcon name={entry.panel.icon} size={15} />
              </button>
            )}
          </For>
        </Show>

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
          <Show when={activePluginPanel()}>
            {(entry) => <span class="plugin-meta">{entry().plugin.id}</span>}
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
          <Match when={activePluginPanel()}>
            {(entry) => (
              <Show
                when={entry().panel.kind === "declarative"}
                fallback={
                  <PluginCanvas
                    plugin={entry().plugin}
                    panelId={entry().panel.id}
                    store={props.store}
                  />
                }
              >
                <DeclarativePluginPanel
                  plugin={entry().plugin}
                  panel={entry().panel}
                  store={props.store}
                />
              </Show>
            )}
          </Match>
        </Switch>
      </div>
    </aside>
  );
}

import { For, Match, Show, Switch, createMemo } from "solid-js";
import { findMatchingPlugin } from "../lib/pluginHost";
import {
  isImagePath,
  isSvgPath,
  type FileTab,
  type PluginViewTab,
  type StudioStore,
} from "../lib/store";
import { CodeEditor } from "./CodeEditor";
import {
  IconCode,
  IconEye,
  IconMoon,
  IconPanelLeft,
  IconPopout,
  IconSave,
  IconSearch,
  IconSun,
} from "./Icons";
import { MediaViewer } from "./MediaViewer";
import { PluginCanvas } from "./PluginCanvas";

export function RightPane(props: { store: StudioStore; isPopout?: boolean }) {
  const ws = () => props.store.workspace();

  const projectLabel = createMemo(() => {
    const proj = ws()?.project;
    if (!proj) return null;
    if (proj.company && proj.project) return `${proj.company}/${proj.project}`;
    return proj.project ?? proj.company ?? null;
  });

  const activeTab = createMemo(() => {
    const id = props.store.activeTabId();
    return props.store.tabs().find((t) => t.id === id) ?? null;
  });

  const activeFileTab = createMemo<FileTab | null>(() => {
    const tab = activeTab();
    return tab && tab.kind === "file" ? tab : null;
  });

  const activePluginViewTab = createMemo<PluginViewTab | null>(() => {
    const tab = activeTab();
    return tab && tab.kind === "plugin-view" ? tab : null;
  });

  const matchedPlugin = createMemo(() => {
    const tab = activeFileTab();
    if (!tab) return null;
    return findMatchingPlugin(props.store.plugins(), tab.path);
  });

  const canToggleVisual = createMemo(() => {
    const tab = activeFileTab();
    if (!tab) return false;
    return isSvgPath(tab.path) || Boolean(matchedPlugin());
  });

  const activePluginForView = createMemo(() => {
    const viewTab = activePluginViewTab();
    if (!viewTab) return null;
    return props.store.plugins().find((p) => p.id === viewTab.pluginId) ?? null;
  });

  return (
    <main class="right-pane">
      {/* Minimal context bar directly above the file tabs */}
      <header class="right-topbar">
        <div class="right-topbar-left">
          <Show when={!props.isPopout && props.store.leftCollapsed()}>
            <button
              class="btn btn-icon-sm btn-ghost"
              title="Show left pane (Cmd+B)"
              aria-label="Show left pane"
              onClick={() => props.store.setLeftCollapsed(false)}
            >
              <IconPanelLeft size={14} />
            </button>
          </Show>

          <Show when={ws()}>
            {(info) => (
              <div class="context-crumbs">
                <span class="crumb-item crumb-workspace" title={`Workspace: ${info().root}`}>
                  {info().name}
                </span>

                <Show when={projectLabel()}>
                  {(proj) => (
                    <>
                      <span class="crumb-sep">/</span>
                      <span class="crumb-item crumb-project" title="Active project (.aeckit)">
                        {proj()}
                      </span>
                    </>
                  )}
                </Show>

                <Show when={info().git.isRepo && info().git.branch}>
                  <>
                    <span class="crumb-sep">·</span>
                    <span class="crumb-git" title="Current Git branch">
                      git:{info().git.branch}
                    </span>
                  </>
                </Show>
              </div>
            )}
          </Show>
        </div>

        <div class="right-topbar-right">
          <button
            class="btn btn-icon-sm btn-ghost"
            onClick={() => props.store.setQuickOpenVisible(true)}
            title="Quick open file or plugin view (Cmd+P)"
            aria-label="Quick open"
          >
            <IconSearch size={13} />
          </button>

          <button
            class="btn btn-icon-sm btn-ghost"
            onClick={() => props.store.toggleTheme()}
            title={
              props.store.theme() === "dark"
                ? "Switch to light mode"
                : "Switch to dark mode"
            }
            aria-label="Toggle color theme"
          >
            <Show when={props.store.theme() === "dark"} fallback={<IconMoon size={13} />}>
              <IconSun size={13} />
            </Show>
          </button>

          <span
            class={`ws-indicator ${props.store.wsConnected() ? "live" : "error"}`}
            title={
              props.store.wsConnected()
                ? "Live — connected to studio server"
                : "Error — disconnected from studio server"
            }
            aria-label={props.store.wsConnected() ? "Live" : "Error"}
          />
        </div>
      </header>

      <Show when={props.store.tabs().length > 0}>
        <div class="tab-strip" role="tablist">
          <For each={props.store.tabs()}>
            {(tab) => (
              <div
                class={`tab-item ${props.store.activeTabId() === tab.id ? "active" : ""}`}
                role="tab"
                onClick={() => props.store.setActiveTabId(tab.id)}
              >
                <span>{tab.title}</span>
                <Show when={tab.kind === "file" && tab.dirty}>
                  <span class="tab-dirty" title="Unsaved changes" />
                </Show>
                <button
                  class="tab-close"
                  title="Close tab"
                  onClick={(e) => {
                    e.stopPropagation();
                    props.store.closeTab(tab.id);
                  }}
                >
                  ×
                </button>
              </div>
            )}
          </For>
        </div>
      </Show>

      <Switch
        fallback={
          <div class="empty-viewer">
            <div class="empty-card">
              <h2>Viewer Ready</h2>
              <p>
                Open any text, JSON, Markdown, Python, or SVG file from the{" "}
                <strong>Files</strong> panel — or ask <strong>Gemini</strong> to inspect or
                generate workspace files.
              </p>
              <div style={{ display: "flex", gap: "8px", "flex-wrap": "wrap" }}>
                <button class="btn" onClick={() => props.store.setLeftMode("files")}>
                  Browse Files
                </button>
                <button class="btn" onClick={() => props.store.setQuickOpenVisible(true)}>
                  Quick Open <span class="kbd">Cmd+P</span>
                </button>
              </div>
            </div>
          </div>
        }
      >
        {/* ---- File Tab ---- */}
        <Match when={activeFileTab()}>
          {(tab) => (
            <>
              <div class="viewer-toolbar">
                <span class="viewer-path" title={tab().path}>
                  {tab().path}
                </span>

                <div style={{ display: "flex", "align-items": "center", gap: "6px" }}>
                  <Show when={canToggleVisual()}>
                    <div class="segmented">
                      <button
                        class={tab().viewMode === "visual" ? "active" : ""}
                        title="Visual canvas"
                        aria-label="Visual canvas"
                        onClick={() => props.store.setTabViewMode(tab().id, "visual")}
                      >
                        <IconEye size={13} />
                      </button>
                      <button
                        class={tab().viewMode === "code" ? "active" : ""}
                        title="Source code"
                        aria-label="Source code"
                        onClick={() => props.store.setTabViewMode(tab().id, "code")}
                      >
                        <IconCode size={13} />
                      </button>
                    </div>
                  </Show>

                  <Show when={!tab().isBinary}>
                    <button
                      class={`btn btn-icon ${tab().dirty ? "btn-primary" : ""}`}
                      title="Save file (Cmd+S)"
                      aria-label="Save file"
                      disabled={!tab().dirty}
                      onClick={() => void props.store.saveFileTab(tab().id)}
                    >
                      <IconSave size={14} />
                    </button>
                  </Show>

                  <Show when={!props.isPopout}>
                    <button
                      class="btn btn-icon"
                      title="Pop out file to its own window"
                      aria-label="Pop out file"
                      onClick={() =>
                        props.store.openPopout(
                          { popout: "file", path: tab().path, mode: tab().viewMode },
                          1040,
                          780
                        )
                      }
                    >
                      <IconPopout size={13} />
                    </button>
                  </Show>
                </div>
              </div>

              <Show when={tab().externalConflict}>
                <div class="conflict-banner">
                  <span>File changed on disk while you have unsaved edits.</span>
                  <div style={{ display: "flex", gap: "6px" }}>
                    <button
                      class="btn"
                      onClick={() => void props.store.reloadFileTab(tab().id)}
                    >
                      Reload Disk
                    </button>
                    <button
                      class="btn btn-primary"
                      onClick={() => void props.store.saveFileTab(tab().id, true)}
                    >
                      Overwrite Disk
                    </button>
                    <button
                      class="btn"
                      onClick={() => props.store.dismissConflict(tab().id)}
                    >
                      Keep Local
                    </button>
                  </div>
                </div>
              </Show>

              <Show when={tab().error}>
                <div class="conflict-banner">
                  <span>{tab().error}</span>
                </div>
              </Show>

              <div class="viewer-body">
                <Show
                  when={!tab().loading}
                  fallback={
                    <div style={{ padding: "16px", color: "var(--muted)" }}>Loading…</div>
                  }
                >
                  <Switch>
                    <Match when={tab().viewMode === "visual" && matchedPlugin()}>
                      {(plugin) => (
                        <PluginCanvas
                          plugin={plugin()}
                          filePath={tab().path}
                          store={props.store}
                        />
                      )}
                    </Match>

                    <Match when={tab().viewMode === "visual" && isSvgPath(tab().path)}>
                      <MediaViewer
                        kind="svg"
                        content={tab().content}
                        mimeType={tab().mimeType}
                        name={tab().title}
                      />
                    </Match>

                    <Match when={tab().isBinary && isImagePath(tab().path)}>
                      <MediaViewer
                        kind="image"
                        content={tab().content}
                        mimeType={tab().mimeType}
                        name={tab().title}
                      />
                    </Match>

                    <Match when={tab().isBinary}>
                      <div class="empty-viewer">
                        <div class="empty-card">
                          <h2>Binary File</h2>
                          <p>
                            <code>{tab().path}</code> ({tab().mimeType}) cannot be edited as
                            plain text. Enable a matching plugin to inspect it visually.
                          </p>
                        </div>
                      </div>
                    </Match>

                    <Match when={!tab().isBinary}>
                      <CodeEditor
                        path={tab().path}
                        value={tab().content}
                        onChange={(val) => props.store.updateTabContent(tab().id, val)}
                        onSave={() => void props.store.saveFileTab(tab().id)}
                      />
                    </Match>
                  </Switch>
                </Show>
              </div>
            </>
          )}
        </Match>

        {/* ---- Plugin View Tab ---- */}
        <Match when={activePluginViewTab()}>
          {(viewTab) => (
            <>
              <div class="viewer-toolbar">
                <span class="viewer-path">
                  plugin:{viewTab().pluginId} / {viewTab().viewId}
                </span>
                <Show when={!props.isPopout}>
                  <button
                    class="btn btn-icon"
                    title="Pop out plugin view to its own window"
                    aria-label="Pop out plugin view"
                    onClick={() =>
                      props.store.openPopout(
                        {
                          popout: "plugin",
                          plugin: viewTab().pluginId,
                          view: viewTab().viewId,
                          title: viewTab().title,
                        },
                        1040,
                        780
                      )
                    }
                  >
                    <IconPopout size={13} />
                  </button>
                </Show>
              </div>
              <Show
                when={activePluginForView()}
                fallback={
                  <div class="empty-viewer">
                    <div class="empty-card">
                      <h2>Plugin Unavailable</h2>
                      <p>Enable plugin <code>{viewTab().pluginId}</code> to view this tab.</p>
                    </div>
                  </div>
                }
              >
                {(plugin) => (
                  <PluginCanvas
                    plugin={plugin()}
                    viewId={viewTab().viewId}
                    store={props.store}
                  />
                )}
              </Show>
            </>
          )}
        </Match>
      </Switch>
    </main>
  );
}

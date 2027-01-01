import {
  For,
  Match,
  Show,
  Switch,
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
} from "solid-js";
import { api } from "../lib/api";
import {
  findMatchingPlugin,
  type InspectorTab,
  type StudioInspectorHost,
} from "../lib/pluginHost";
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
  IconPanelRight,
  IconPopout,
  IconSave,
  IconSearch,
  IconSun,
} from "./Icons";
import { MediaViewer } from "./MediaViewer";
import { PluginCanvas } from "./PluginCanvas";

export function RightPane(props: { store: StudioStore; isPopout?: boolean }) {
  const ws = () => props.store.workspace();
  const [draggingInspector, setDraggingInspector] = createSignal(false);

  // Persistent DOM container for plugin <Portal> / mount into Right Inspector
  const inspectorContainer = document.createElement("div");
  inspectorContainer.className = "inspector-plugin-host";

  // Optional secondary file buffer when a plugin points `setSourcePath(...)` at a different file
  const [extSourceContent, setExtSourceContent] = createSignal("");
  const [extSourceSaved, setExtSourceSaved] = createSignal("");
  const [extSourceMtime, setExtSourceMtime] = createSignal<number>(0);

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
    return findMatchingPlugin(props.store.plugins(), tab.path, tab.content);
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

  const isVisualCanvasActive = createMemo(() => {
    const f = activeFileTab();
    if (f) {
      return f.viewMode === "visual" && (Boolean(matchedPlugin()) || isSvgPath(f.path));
    }
    return Boolean(activePluginViewTab());
  });

  const effectiveSourcePath = createMemo<string | null>(() => {
    const override = props.store.inspectorSourcePath();
    if (override) return override;
    const f = activeFileTab();
    if (f && !f.isBinary) return f.path;
    return null;
  });

  const hasInspectorContent = createMemo(() => {
    return isVisualCanvasActive() && (props.store.inspectorAvailable() || Boolean(effectiveSourcePath()));
  });

  const activeInspectorTab = createMemo<InspectorTab>(() => {
    if (!props.store.inspectorAvailable()) return "source";
    return props.store.inspectorTab();
  });

  // Reset plugin-owned inspector registrations whenever active tab or viewMode switches
  createEffect(() => {
    props.store.activeTabId();
    activeFileTab()?.viewMode;
    props.store.setInspectorAvailable(false);
    props.store.setInspectorTitle("Properties");
    props.store.setInspectorSourcePath(null);
    inspectorContainer.innerHTML = "";
  });

  // Load external source file when plugin points `setSourcePath` at a file other than activeFileTab
  createEffect(() => {
    const targetPath = effectiveSourcePath();
    const activePath = activeFileTab()?.path ?? null;
    if (!targetPath || targetPath === activePath) return;

    let cancelled = false;
    const loadExternal = async () => {
      try {
        const res = await api.readFile(targetPath);
        if (cancelled) return;
        setExtSourceContent(res.content);
        setExtSourceSaved(res.content);
        setExtSourceMtime(res.mtime);
      } catch {
        // ignore missing file
      }
    };
    void loadExternal();
    const unsub = props.store.subscribeFiles((ev) => {
      if (ev.path === targetPath && extSourceContent() === extSourceSaved()) {
        void loadExternal();
      }
    });
    onCleanup(() => {
      cancelled = true;
      unsub();
    });
  });

  const saveExternalSource = async () => {
    const targetPath = effectiveSourcePath();
    if (!targetPath) return;
    const res = await api.writeFile(targetPath, extSourceContent(), extSourceMtime() || undefined);
    setExtSourceSaved(extSourceContent());
    setExtSourceMtime(res.mtime);
  };

  const inspectorHost: StudioInspectorHost = {
    container: inspectorContainer,
    setAvailable: (available) => {
      props.store.setInspectorAvailable(available);
      if (available && props.store.inspectorTab() !== "source") {
        props.store.setInspectorTab("properties");
      }
    },
    setOpen: (open) => props.store.setInspectorOpen(open),
    setTab: (tab) => props.store.setInspectorTab(tab),
    setTitle: (title) => props.store.setInspectorTitle(title || "Properties"),
    setSourcePath: (path) => props.store.setInspectorSourcePath(path),
    isOpen: () => props.store.inspectorOpen(),
    activeTab: () => activeInspectorTab(),
    onChange: (cb) => props.store.subscribeInspector(cb),
  };

  const handleInspectorSplitDown = (e: PointerEvent) => {
    e.preventDefault();
    setDraggingInspector(true);
    const startX = e.clientX;
    const startWidth = props.store.inspectorWidth();

    const onMove = (ev: PointerEvent) => {
      const next = Math.max(
        260,
        Math.min(window.innerWidth * 0.5, startWidth - (ev.clientX - startX))
      );
      props.store.setInspectorWidth(Math.round(next));
    };

    const onUp = () => {
      setDraggingInspector(false);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const sourceTabLabel = createMemo(() => {
    const p = effectiveSourcePath();
    if (!p) return "Source";
    if (p.toLowerCase().endsWith(".json")) return "JSON";
    if (p.toLowerCase().endsWith(".svg")) return "SVG";
    return "Source";
  });

  const isUsingActiveFileForSource = createMemo(() => {
    const p = effectiveSourcePath();
    return Boolean(p && activeFileTab() && activeFileTab()!.path === p);
  });

  const isInspectorSourceDirty = createMemo(() => {
    if (isUsingActiveFileForSource()) return Boolean(activeFileTab()?.dirty);
    return extSourceContent() !== extSourceSaved();
  });

  const saveInspectorSource = () => {
    if (isUsingActiveFileForSource()) {
      const f = activeFileTab();
      if (f) void props.store.saveFileTab(f.id);
    } else {
      void saveExternalSource();
    }
  };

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

      {/* Main Viewer + Collapsible Right Inspector Split */}
      <div class="viewer-split">
        <div class="viewer-main">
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

                      <Show when={hasInspectorContent()}>
                        <button
                          class={`btn btn-icon ${props.store.inspectorOpen() ? "btn-active" : ""}`}
                          title="Toggle right inspector (Cmd+I)"
                          aria-label="Toggle right inspector"
                          onClick={() =>
                            props.store.setInspectorOpen(!props.store.inspectorOpen())
                          }
                        >
                          <IconPanelRight size={14} />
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
                              inspector={inspectorHost}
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
                    <div style={{ display: "flex", "align-items": "center", gap: "6px" }}>
                      <Show when={hasInspectorContent()}>
                        <button
                          class={`btn btn-icon ${props.store.inspectorOpen() ? "btn-active" : ""}`}
                          title="Toggle right inspector (Cmd+I)"
                          aria-label="Toggle right inspector"
                          onClick={() =>
                            props.store.setInspectorOpen(!props.store.inspectorOpen())
                          }
                        >
                          <IconPanelRight size={14} />
                        </button>
                      </Show>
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
                  </div>
                  <Show
                    when={activePluginForView()}
                    fallback={
                      <div class="empty-viewer">
                        <div class="empty-card">
                          <h2>Plugin Unavailable</h2>
                          <p>
                            Enable plugin <code>{viewTab().pluginId}</code> to view this tab.
                          </p>
                        </div>
                      </div>
                    }
                  >
                    {(plugin) => (
                      <PluginCanvas
                        plugin={plugin()}
                        viewId={viewTab().viewId}
                        inspector={inspectorHost}
                        store={props.store}
                      />
                    )}
                  </Show>
                </>
              )}
            </Match>
          </Switch>
        </div>

        {/* Resizable Right Inspector Handle */}
        <Show when={hasInspectorContent() && props.store.inspectorOpen()}>
          <div
            class={`split-handle ${draggingInspector() ? "dragging" : ""}`}
            onPointerDown={handleInspectorSplitDown}
            title="Drag to resize inspector"
          />
        </Show>

        {/* Persistent Right Inspector Pane (hidden via CSS when collapsed so plugin portals keep state) */}
        <aside
          class="inspector-pane"
          style={{
            width: `${props.store.inspectorWidth()}px`,
            display: hasInspectorContent() && props.store.inspectorOpen() ? "flex" : "none",
          }}
          aria-label="Inspector pane"
        >
          <div class="inspector-header">
            <Show
              when={props.store.inspectorAvailable() && effectiveSourcePath()}
              fallback={
                <span class="left-header-title">
                  {props.store.inspectorAvailable()
                    ? props.store.inspectorTitle()
                    : sourceTabLabel()}
                </span>
              }
            >
              <div class="segmented" role="tablist" aria-label="Inspector mode">
                <button
                  class={activeInspectorTab() === "properties" ? "active" : ""}
                  onClick={() => props.store.setInspectorTab("properties")}
                >
                  {props.store.inspectorTitle()}
                </button>
                <button
                  class={activeInspectorTab() === "source" ? "active" : ""}
                  onClick={() => props.store.setInspectorTab("source")}
                >
                  {sourceTabLabel()}
                </button>
              </div>
            </Show>

            <div style={{ display: "flex", "align-items": "center", gap: "4px" }}>
              <Show when={activeInspectorTab() === "source" && effectiveSourcePath()}>
                <button
                  class={`btn btn-icon-sm ${isInspectorSourceDirty() ? "btn-primary" : ""}`}
                  title="Save JSON/Source (Cmd+S)"
                  aria-label="Save inspector source"
                  disabled={!isInspectorSourceDirty()}
                  onClick={saveInspectorSource}
                >
                  <IconSave size={12} />
                </button>
              </Show>
              <button
                class="btn btn-icon-sm btn-ghost"
                title="Close inspector (Cmd+I)"
                aria-label="Close inspector"
                onClick={() => props.store.setInspectorOpen(false)}
              >
                ×
              </button>
            </div>
          </div>

          <div class="inspector-body">
            {/* Plugin-mounted Properties container (always in DOM, hidden when viewing JSON/Source) */}
            <div
              class="inspector-slot-wrap"
              style={{
                display:
                  props.store.inspectorAvailable() && activeInspectorTab() === "properties"
                    ? "block"
                    : "none",
              }}
              ref={(el) => {
                if (el && inspectorContainer.parentElement !== el) {
                  el.appendChild(inspectorContainer);
                }
              }}
            />

            {/* Live CodeMirror 6 JSON/Source Editor */}
            <Show when={activeInspectorTab() === "source" && effectiveSourcePath()}>
              {(srcPath) => (
                <div class="inspector-source-wrap">
                  <CodeEditor
                    path={srcPath()}
                    value={
                      isUsingActiveFileForSource()
                        ? (activeFileTab()?.content ?? "")
                        : extSourceContent()
                    }
                    onChange={(val) => {
                      if (isUsingActiveFileForSource()) {
                        const f = activeFileTab();
                        if (f) props.store.updateTabContent(f.id, val);
                      } else {
                        setExtSourceContent(val);
                      }
                    }}
                    onSave={saveInspectorSource}
                  />
                </div>
              )}
            </Show>
          </div>
        </aside>
      </div>
    </main>
  );
}

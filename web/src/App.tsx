import { Match, Show, Switch, createMemo, createSignal, onCleanup, onMount } from "solid-js";
import { createStudioStore, type TabViewMode } from "./lib/store";
import { ChatPanel } from "./components/ChatPanel";
import { IconMoon, IconSun } from "./components/Icons";
import { LeftPane } from "./components/LeftPane";
import { RightPane } from "./components/RightPane";
import { QuickOpenModal } from "./components/QuickOpenModal";

type PopoutSpec =
  | { kind: "none" }
  | { kind: "chat"; sessionId: string | null }
  | { kind: "file"; path: string; mode: TabViewMode | null }
  | { kind: "plugin"; pluginId: string; viewId: string; title: string };

function parsePopoutSpec(): PopoutSpec {
  const params = new URLSearchParams(window.location.search);
  const kind = params.get("popout");
  if (kind === "chat") {
    return { kind: "chat", sessionId: params.get("session") };
  }
  if (kind === "file") {
    const path = params.get("path");
    if (path) {
      const modeParam = params.get("mode");
      const mode: TabViewMode | null =
        modeParam === "visual" || modeParam === "code" ? modeParam : null;
      return { kind: "file", path, mode };
    }
  }
  if (kind === "plugin") {
    const pluginId = params.get("plugin");
    const viewId = params.get("view");
    if (pluginId && viewId) {
      return {
        kind: "plugin",
        pluginId,
        viewId,
        title: params.get("title") || viewId,
      };
    }
  }
  return { kind: "none" };
}

export function App() {
  const store = createStudioStore();
  const popout = parsePopoutSpec();
  const [dragging, setDragging] = createSignal(false);

  const projectLabel = createMemo(() => {
    const proj = store.workspace()?.project;
    if (!proj) return null;
    if (proj.company && proj.project) return `${proj.company}/${proj.project}`;
    return proj.project ?? proj.company ?? null;
  });

  onMount(() => {
    void (async () => {
      await store.init();
      if (popout.kind === "chat") {
        if (popout.sessionId) {
          store.setActiveSessionId(popout.sessionId);
        }
        document.title = `${store.activeSession()?.title ?? "Chat"} — aeckit/studio`;
      } else if (popout.kind === "file") {
        await store.openFile(popout.path);
        if (popout.mode) {
          store.setTabViewMode(`file:${popout.path}`, popout.mode);
        }
        document.title = `${popout.path} — aeckit/studio`;
      } else if (popout.kind === "plugin") {
        store.openPluginView(popout.pluginId, popout.viewId, popout.title);
        document.title = `${popout.title} — aeckit/studio`;
      }
    })();

    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "p") {
        e.preventDefault();
        store.setQuickOpenVisible((v) => !v);
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "i") {
        e.preventDefault();
        store.setInspectorOpen(!store.inspectorOpen());
      } else if (popout.kind === "none" && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "b") {
        e.preventDefault();
        store.setLeftCollapsed((v) => !v);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    onCleanup(() => {
      window.removeEventListener("keydown", onKeyDown);
      store.dispose();
    });
  });

  const handleSplitPointerDown = (e: PointerEvent) => {
    e.preventDefault();
    setDragging(true);
    const startX = e.clientX;
    const startWidth = store.leftWidth();

    const onMove = (ev: PointerEvent) => {
      const next = Math.max(
        260,
        Math.min(window.innerWidth * 0.65, startWidth + (ev.clientX - startX))
      );
      store.setLeftWidth(Math.round(next));
    };

    const onUp = () => {
      setDragging(false);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  return (
    <div class="studio-shell">
      <Switch>
        {/* ---- Popped-out Chat Window ---- */}
        <Match when={popout.kind === "chat"}>
          <header class="right-topbar">
            <div class="right-topbar-left">
              <Show when={store.workspace()}>
                {(info) => (
                  <div class="context-crumbs">
                    <span class="crumb-item crumb-workspace">{info().name}</span>
                    <Show when={projectLabel()}>
                      {(proj) => (
                        <>
                          <span class="crumb-sep">/</span>
                          <span class="crumb-item crumb-project">{proj()}</span>
                        </>
                      )}
                    </Show>
                    <Show when={info().git.isRepo && info().git.branch}>
                      <>
                        <span class="crumb-sep">·</span>
                        <span class="crumb-git">git:{info().git.branch}</span>
                      </>
                    </Show>
                  </div>
                )}
              </Show>
            </div>
            <div class="right-topbar-right">
              <button
                class="btn btn-icon-sm btn-ghost"
                onClick={() => store.toggleTheme()}
                title={store.theme() === "dark" ? "Switch to light mode" : "Switch to dark mode"}
                aria-label="Toggle color theme"
              >
                <Show when={store.theme() === "dark"} fallback={<IconMoon size={13} />}>
                  <IconSun size={13} />
                </Show>
              </button>
              <span
                class={`ws-indicator ${store.wsConnected() ? "live" : "error"}`}
                title={
                  store.wsConnected()
                    ? "Live — connected to studio server"
                    : "Error — disconnected from studio server"
                }
              />
            </div>
          </header>
          <ChatPanel store={store} isPopout={true} />
        </Match>

        {/* ---- Popped-out File or Plugin Viewer Window ---- */}
        <Match when={popout.kind === "file" || popout.kind === "plugin"}>
          <RightPane store={store} isPopout={true} />
        </Match>

        {/* ---- Standard Two-Pane Studio ---- */}
        <Match when={popout.kind === "none"}>
          <div class="panes-container">
            <Show when={!store.leftCollapsed()}>
              <LeftPane store={store} />
              <div
                class={`split-handle ${dragging() ? "dragging" : ""}`}
                onPointerDown={handleSplitPointerDown}
                title="Drag to resize panes"
              />
            </Show>

            <RightPane store={store} />
          </div>
        </Match>
      </Switch>

      <QuickOpenModal store={store} />
    </div>
  );
}

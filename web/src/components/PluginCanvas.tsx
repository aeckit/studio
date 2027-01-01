import { Show, createEffect, createSignal, onCleanup } from "solid-js";
import type { PluginInfo } from "../lib/api";
import { createStudioHost, loadPluginModule, type StudioInspectorHost } from "../lib/pluginHost";
import type { StudioStore } from "../lib/store";

export function PluginCanvas(props: {
  plugin: PluginInfo;
  filePath?: string;
  viewId?: string;
  panelId?: string;
  inspector?: StudioInspectorHost;
  store: StudioStore;
}) {
  const [error, setError] = createSignal<string | null>(null);
  let mountRef: HTMLDivElement | undefined;

  createEffect(() => {
    const plugin = props.plugin;
    const filePath = props.filePath;
    const viewId = props.viewId;
    const panelId = props.panelId;
    const inspector = props.inspector;

    let disposed = false;
    let pluginCleanup: (() => void) | undefined;

    setError(null);
    if (mountRef) {
      mountRef.innerHTML = "";
    }

    if (!plugin.entryUrl) {
      setError("Plugin does not declare a frontend `entry` module.");
      return;
    }

    const host = createStudioHost({
      pluginId: plugin.id,
      filePath,
      viewId,
      panelId,
      inspector,
      getSettings: () => props.store.getPluginSettings(plugin.id),
      subscribeSettings: (cb) => props.store.subscribePluginSettings(plugin.id, cb),
      subscribeFiles: props.store.subscribeFiles,
      openFile: (path) => void props.store.openFile(path),
      openView: (id, title) => props.store.openPluginView(plugin.id, id, title ?? id),
      sendToChat: (prompt) => props.store.sendPrompt(prompt),
    });

    const entryUrl = plugin.entryUrl;
    void (async () => {
      try {
        const mod = await loadPluginModule(entryUrl);
        if (disposed || !mountRef) return;
        const result = await mod.mount(mountRef, host);
        if (disposed) {
          if (typeof result === "function") result();
          return;
        }
        if (typeof result === "function") {
          pluginCleanup = result;
        }
      } catch (err) {
        if (!disposed) {
          setError(err instanceof Error ? err.message : String(err));
        }
      }
    })();

    onCleanup(() => {
      disposed = true;
      try {
        pluginCleanup?.();
      } catch {
        // ignore plugin cleanup error
      }
      if (mountRef) {
        mountRef.innerHTML = "";
      }
    });
  });

  return (
    <div class="viewer-body">
      <Show when={error()}>
        <div class="conflict-banner">
          <span>Plugin '{props.plugin.id}' failed to mount: {error()}</span>
        </div>
      </Show>
      <div class="plugin-mount-root" ref={mountRef} />
    </div>
  );
}

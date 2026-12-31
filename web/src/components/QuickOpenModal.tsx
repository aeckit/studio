import { For, Show, createEffect, createMemo, createSignal } from "solid-js";
import type { StudioStore } from "../lib/store";

interface QuickItem {
  id: string;
  label: string;
  badge: string;
  onSelect: () => void;
}

export function QuickOpenModal(props: { store: StudioStore }) {
  const [query, setQuery] = createSignal("");
  const [selectedIdx, setSelectedIdx] = createSignal(0);
  let inputRef: HTMLInputElement | undefined;

  createEffect(() => {
    if (props.store.quickOpenVisible()) {
      setQuery("");
      setSelectedIdx(0);
      queueMicrotask(() => inputRef?.focus());
    }
  });

  const items = createMemo<QuickItem[]>(() => {
    const q = query().trim().toLowerCase();
    const list: QuickItem[] = [];

    for (const plugin of props.store.plugins()) {
      if (!plugin.enabled) continue;
      for (const panel of plugin.leftPanels) {
        list.push({
          id: `panel:${plugin.id}:${panel.id}`,
          label: `${plugin.name}: ${panel.title}`,
          badge: "PANEL",
          onSelect: () => {
            props.store.setLeftCollapsed(false);
            props.store.setLeftMode(`plugin:${plugin.id}:${panel.id}`);
          },
        });
      }
      for (const view of plugin.views) {
        list.push({
          id: `view:${plugin.id}:${view.id}`,
          label: `${plugin.name}: ${view.title}`,
          badge: "PLUGIN VIEW",
          onSelect: () => props.store.openPluginView(plugin.id, view.id, view.title),
        });
      }
    }

    for (const file of props.store.allFiles()) {
      list.push({
        id: `file:${file}`,
        label: file,
        badge: "FILE",
        onSelect: () => void props.store.openFile(file),
      });
    }

    if (!q) return list.slice(0, 40);
    return list.filter((item) => item.label.toLowerCase().includes(q)).slice(0, 40);
  });

  const close = () => props.store.setQuickOpenVisible(false);

  const handleKeyDown = (e: KeyboardEvent) => {
    const current = items();
    if (e.key === "Escape") {
      e.preventDefault();
      close();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setSelectedIdx((i) => Math.min(i + 1, Math.max(0, current.length - 1)));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSelectedIdx((i) => Math.max(0, i - 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const target = current[selectedIdx()];
      if (target) {
        target.onSelect();
        close();
      }
    }
  };

  return (
    <Show when={props.store.quickOpenVisible()}>
      <div class="modal-backdrop" onClick={close}>
        <div class="modal-panel" onClick={(e) => e.stopPropagation()}>
          <input
            ref={inputRef}
            class="modal-search"
            placeholder="Open file or plugin view…"
            value={query()}
            onInput={(e) => {
              setQuery(e.currentTarget.value);
              setSelectedIdx(0);
            }}
            onKeyDown={handleKeyDown}
          />
          <div class="modal-list">
            <Show
              when={items().length > 0}
              fallback={
                <div style={{ padding: "12px 14px", color: "var(--muted)" }}>
                  No matching files or plugin views.
                </div>
              }
            >
              <For each={items()}>
                {(item, idx) => (
                  <button
                    class={`modal-item ${idx() === selectedIdx() ? "selected" : ""}`}
                    onClick={() => {
                      item.onSelect();
                      close();
                    }}
                  >
                    <span>{item.label}</span>
                    <span class="tag">{item.badge}</span>
                  </button>
                )}
              </For>
            </Show>
          </div>
        </div>
      </div>
    </Show>
  );
}

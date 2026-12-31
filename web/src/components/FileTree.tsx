import { For, Show, createSignal } from "solid-js";
import type { TreeNode } from "../lib/api";
import type { StudioStore } from "../lib/store";
import {
  IconEdit,
  IconEye,
  IconEyeOff,
  IconFilePlus,
  IconFolderPlus,
  IconTrash,
} from "./Icons";

export function FileTree(props: { store: StudioStore }) {
  const [expanded, setExpanded] = createSignal<Record<string, boolean>>({});
  const [creatingKind, setCreatingKind] = createSignal<"file" | "directory" | null>(null);
  const [newPath, setNewPath] = createSignal("");
  const [error, setError] = createSignal<string | null>(null);

  const toggleDir = (path: string) => {
    setExpanded((prev) => ({ ...prev, [path]: !prev[path] }));
  };

  const handleCreate = async (e: Event) => {
    e.preventDefault();
    const kind = creatingKind();
    const target = newPath().trim();
    if (!kind || !target) return;
    setError(null);
    try {
      await props.store.createEntry(target, kind);
      setCreatingKind(null);
      setNewPath("");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleRename = async (node: TreeNode, e: MouseEvent) => {
    e.stopPropagation();
    const next = window.prompt(`Rename '${node.path}' to:`, node.path);
    if (!next || next.trim() === node.path) return;
    setError(null);
    try {
      await props.store.renameEntry(node.path, next.trim());
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDelete = async (node: TreeNode, e: MouseEvent) => {
    e.stopPropagation();
    const ok = window.confirm(`Delete '${node.path}'?`);
    if (!ok) return;
    setError(null);
    try {
      await props.store.deleteEntry(node.path);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const activeFilePath = () => {
    const id = props.store.activeTabId();
    return id?.startsWith("file:") ? id.slice(5) : null;
  };

  const renderNodes = (nodes: TreeNode[], depth: number) => (
    <For each={nodes}>
      {(node) => {
        const isDir = node.kind === "directory";
        const isOpen = () => Boolean(expanded()[node.path]);
        const isActive = () => !isDir && activeFilePath() === node.path;

        return (
          <>
            <div
              class={`tree-row ${isActive() ? "active" : ""}`}
              style={{ "padding-left": `${10 + depth * 14}px` }}
              onClick={() => {
                if (isDir) {
                  toggleDir(node.path);
                } else {
                  void props.store.openFile(node.path);
                }
              }}
            >
              <div class="tree-row-main">
                <span class="tree-caret">{isDir ? (isOpen() ? "v" : ">") : "·"}</span>
                <span class={`tree-name ${isDir ? "dir" : ""}`} title={node.path}>
                  {node.name}
                </span>
              </div>

              <div style={{ display: "flex", "align-items": "center", gap: "4px" }}>
                <Show when={node.gitStatus}>
                  <span class={`git-dot ${node.gitStatus === "?" ? "untracked" : ""}`}>
                    {node.gitStatus}
                  </span>
                </Show>

                <span class="tree-actions">
                  <button
                    class="btn btn-icon-sm btn-ghost"
                    title="Rename"
                    aria-label="Rename"
                    onClick={(e) => void handleRename(node, e)}
                  >
                    <IconEdit size={12} />
                  </button>
                  <button
                    class="btn btn-icon-sm btn-ghost"
                    title="Delete"
                    aria-label="Delete"
                    onClick={(e) => void handleDelete(node, e)}
                  >
                    <IconTrash size={12} />
                  </button>
                </span>
              </div>
            </div>

            <Show when={isDir && isOpen() && node.children}>
              {renderNodes(node.children!, depth + 1)}
            </Show>
          </>
        );
      }}
    </For>
  );

  return (
    <div class="left-body">
      <div class="panel-subbar">
        <div style={{ display: "flex", gap: "4px" }}>
          <button
            class="btn btn-icon"
            title="New file"
            aria-label="New file"
            onClick={() => {
              setCreatingKind("file");
              setNewPath("");
            }}
          >
            <IconFilePlus size={14} />
          </button>
          <button
            class="btn btn-icon"
            title="New folder"
            aria-label="New folder"
            onClick={() => {
              setCreatingKind("directory");
              setNewPath("");
            }}
          >
            <IconFolderPlus size={14} />
          </button>
        </div>

        <button
          class={`btn btn-icon ${props.store.includeHidden() ? "btn-active" : ""}`}
          title={props.store.includeHidden() ? "Hide dotfiles" : "Show dotfiles"}
          aria-label="Toggle dotfiles"
          onClick={() => void props.store.toggleIncludeHidden()}
        >
          <Show when={props.store.includeHidden()} fallback={<IconEyeOff size={14} />}>
            <IconEye size={14} />
          </Show>
        </button>
      </div>

      <Show when={creatingKind()}>
        {(kind) => (
          <form class="inline-form" onSubmit={(e) => void handleCreate(e)}>
            <input
              class="inline-input"
              placeholder={kind() === "file" ? "path/to/file.json" : "path/to/folder"}
              value={newPath()}
              onInput={(e) => setNewPath(e.currentTarget.value)}
              autofocus
            />
            <button class="btn btn-primary" type="submit">
              Add
            </button>
            <button
              class="btn"
              type="button"
              onClick={() => setCreatingKind(null)}
            >
              ×
            </button>
          </form>
        )}
      </Show>

      <Show when={error()}>
        <div class="conflict-banner">
          <span>{error()}</span>
          <button class="btn" onClick={() => setError(null)}>
            ×
          </button>
        </div>
      </Show>

      <div class="tree-scroll">
        <Show
          when={props.store.tree().length > 0}
          fallback={
            <div style={{ padding: "14px", color: "var(--muted)" }}>
              Workspace directory is empty.
            </div>
          }
        >
          {renderNodes(props.store.tree(), 0)}
        </Show>
      </div>
    </div>
  );
}

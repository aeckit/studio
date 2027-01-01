import { For, Show, createSignal } from "solid-js";
import type { StudioStore } from "../lib/store";
import { IconPlus, IconRefresh } from "./Icons";

export function PluginsPanel(props: { store: StudioStore }) {
  const [showInstall, setShowInstall] = createSignal(false);
  const [installSource, setInstallSource] = createSignal("");
  const [installSymlink, setInstallSymlink] = createSignal(false);
  const [installEnable, setInstallEnable] = createSignal(true);
  const [installing, setInstalling] = createSignal(false);
  const [installError, setInstallError] = createSignal<string | null>(null);
  const [installSuccess, setInstallSuccess] = createSignal<string | null>(null);
  const [confirmRemoveId, setConfirmRemoveId] = createSignal<string | null>(null);

  const handleInstall = async (e: SubmitEvent) => {
    e.preventDefault();
    const src = installSource().trim();
    if (!src) return;
    setInstalling(true);
    setInstallError(null);
    setInstallSuccess(null);
    try {
      const installed = await props.store.installPlugin({
        source: src,
        symlink: installSymlink(),
        force: true,
        enable: installEnable(),
      });
      setInstallSource("");
      setInstallSuccess(`Installed '${String(installed.id ?? src)}'`);
      setShowInstall(false);
    } catch (err) {
      setInstallError(err instanceof Error ? err.message : String(err));
    } finally {
      setInstalling(false);
    }
  };

  const handleRemove = async (pluginId: string) => {
    setInstallError(null);
    setInstallSuccess(null);
    try {
      await props.store.removePlugin(pluginId);
      setConfirmRemoveId(null);
      setInstallSuccess(`Removed '${pluginId}'`);
    } catch (err) {
      setInstallError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div class="left-body">
      <div class="panel-subbar">
        <span class="plugin-meta">.aeckit-studio.json</span>
        <div style={{ display: "inline-flex", gap: "4px", "align-items": "center" }}>
          <button
            class={`btn btn-icon ${showInstall() ? "btn-primary" : ""}`}
            title="Install plugin"
            aria-label="Install plugin"
            onClick={() => {
              setShowInstall((v) => !v);
              setInstallError(null);
            }}
          >
            <IconPlus size={13} />
          </button>
          <button
            class="btn btn-icon"
            title="Refresh discovered plugins"
            aria-label="Refresh plugins"
            onClick={() => void props.store.refreshPlugins()}
          >
            <IconRefresh size={13} />
          </button>
        </div>
      </div>

      <div class="plugins-scroll">
        <Show when={showInstall()}>
          <form class="plugin-card" onSubmit={(e) => void handleInstall(e)}>
            <div class="plugin-title">Install Plugin</div>
            <div class="plugin-meta">
              Local directory, .zip/.tar.gz archive, URL, or github:owner/repo
            </div>
            <input
              class="inline-input"
              type="text"
              placeholder="github:aeckit/dac or /path/to/plugin"
              value={installSource()}
              onInput={(e) => setInstallSource(e.currentTarget.value)}
              required
            />
            <label class="plugin-setting-row">
              <span class="decl-field-label">Enable in workspace</span>
              <input
                type="checkbox"
                checked={installEnable()}
                onChange={(e) => setInstallEnable(e.currentTarget.checked)}
              />
            </label>
            <label class="plugin-setting-row">
              <span class="decl-field-label">Symlink local folder (dev)</span>
              <input
                type="checkbox"
                checked={installSymlink()}
                onChange={(e) => setInstallSymlink(e.currentTarget.checked)}
              />
            </label>
            <div style={{ display: "flex", gap: "6px", "justify-content": "flex-end" }}>
              <button
                type="button"
                class="btn"
                onClick={() => setShowInstall(false)}
                disabled={installing()}
              >
                Cancel
              </button>
              <button type="submit" class="btn btn-primary" disabled={installing()}>
                {installing() ? "Installing…" : "Install"}
              </button>
            </div>
          </form>
        </Show>

        <Show when={installError()}>
          {(err) => (
            <div
              class="plugin-card"
              style={{ "border-color": "var(--danger)", color: "var(--danger)", "font-size": "11.5px" }}
            >
              {err()}
            </div>
          )}
        </Show>

        <Show when={installSuccess()}>
          {(msg) => (
            <div
              class="plugin-card"
              style={{ "border-color": "var(--accent)", color: "var(--accent)", "font-size": "11.5px" }}
            >
              {msg()}
            </div>
          )}
        </Show>

        <Show
          when={props.store.plugins().length > 0}
          fallback={
            <div class="chat-empty">
              <h4>No Plugins Discovered</h4>
              <p>
                Install a plugin with <code>aeckit-studio plugin install &lt;source&gt;</code>,
                click <strong>+</strong> above, or place plugins under{" "}
                <code>~/.aeckit/plugins/</code> or <code>&lt;workspace&gt;/.studio-plugins/</code>.
              </p>
            </div>
          }
        >
          <For each={props.store.plugins()}>
            {(plugin) => (
              <div class="plugin-card">
                <div class="plugin-card-head">
                  <div>
                    <div class="plugin-title">{plugin.name}</div>
                    <div class="plugin-meta">
                      {plugin.id} · v{plugin.version} · {plugin.source}
                    </div>
                  </div>
                  <div style={{ display: "inline-flex", gap: "4px", "align-items": "center" }}>
                    <button
                      class={`btn ${plugin.enabled ? "btn-primary" : ""}`}
                      onClick={() => void props.store.togglePlugin(plugin.id, !plugin.enabled)}
                    >
                      {plugin.enabled ? "Enabled" : "Enable"}
                    </button>
                    <Show when={plugin.source === "user"}>
                      <Show
                        when={confirmRemoveId() === plugin.id}
                        fallback={
                          <button
                            class="btn"
                            title={`Remove '${plugin.id}' from ~/.aeckit/plugins`}
                            onClick={() => setConfirmRemoveId(plugin.id)}
                          >
                            Remove
                          </button>
                        }
                      >
                        <button
                          class="btn"
                          style={{ color: "var(--danger)", "border-color": "var(--danger)" }}
                          onClick={() => void handleRemove(plugin.id)}
                        >
                          Confirm
                        </button>
                        <button class="btn" onClick={() => setConfirmRemoveId(null)}>
                          No
                        </button>
                      </Show>
                    </Show>
                  </div>
                </div>

                <Show when={plugin.description}>
                  <div style={{ "font-size": "12px", color: "var(--muted)" }}>
                    {plugin.description}
                  </div>
                </Show>

                <div class="plugin-tags">
                  <For each={plugin.leftPanels}>
                    {(panel) => <span class="tag">panel:{panel.title}</span>}
                  </For>
                  <For each={plugin.fileMatchers}>
                    {(matcher) => <span class="tag">file:{matcher}</span>}
                  </For>
                  <For each={plugin.jsonTypeMatchers}>
                    {(matcher) => <span class="tag">json:{matcher}</span>}
                  </For>
                  <For each={plugin.skills}>
                    {(skill) => <span class="tag">skill:{skill}</span>}
                  </For>
                  <Show when={plugin.hasActions}>
                    <span class="tag">python:actions</span>
                  </Show>
                </div>

                <Show when={plugin.enabled && plugin.settingsSchema.length > 0}>
                  <details class="plugin-settings">
                    <summary class="plugin-settings-summary">Settings</summary>
                    <div class="plugin-settings-body">
                      <For each={plugin.settingsSchema}>
                        {(field) => {
                          const currentVal = () =>
                            plugin.settings?.[field.name] ?? field.default;
                          return (
                            <label class="plugin-setting-row">
                              <span class="decl-field-label">{field.label}</span>
                              <Show
                                when={field.type === "boolean"}
                                fallback={
                                  <Show
                                    when={field.type === "select"}
                                    fallback={
                                      <input
                                        class="inline-input"
                                        type={field.type === "number" ? "number" : "text"}
                                        value={String(currentVal() ?? "")}
                                        onChange={(e) =>
                                          void props.store.updatePluginSettings(plugin.id, {
                                            [field.name]:
                                              field.type === "number"
                                                ? Number(e.currentTarget.value)
                                                : e.currentTarget.value,
                                          })
                                        }
                                      />
                                    }
                                  >
                                    <select
                                      class="select-compact"
                                      value={String(currentVal() ?? field.options[0] ?? "")}
                                      onChange={(e) =>
                                        void props.store.updatePluginSettings(plugin.id, {
                                          [field.name]: e.currentTarget.value,
                                        })
                                      }
                                    >
                                      <For each={field.options}>
                                        {(opt) => <option value={opt}>{opt}</option>}
                                      </For>
                                    </select>
                                  </Show>
                                }
                              >
                                <input
                                  type="checkbox"
                                  checked={Boolean(currentVal())}
                                  onChange={(e) =>
                                    void props.store.updatePluginSettings(plugin.id, {
                                      [field.name]: e.currentTarget.checked,
                                    })
                                  }
                                />
                              </Show>
                            </label>
                          );
                        }}
                      </For>
                    </div>
                  </details>
                </Show>

                <Show when={plugin.enabled && (plugin.leftPanels.length > 0 || plugin.views.length > 0)}>
                  <div style={{ display: "flex", "flex-wrap": "wrap", gap: "6px" }}>
                    <For each={plugin.leftPanels}>
                      {(panel) => (
                        <button
                          class="btn"
                          onClick={() =>
                            props.store.setLeftMode(`plugin:${plugin.id}:${panel.id}`)
                          }
                        >
                          Panel: {panel.title}
                        </button>
                      )}
                    </For>
                    <For each={plugin.views}>
                      {(view) => (
                        <button
                          class="btn"
                          onClick={() =>
                            props.store.openPluginView(plugin.id, view.id, view.title)
                          }
                        >
                          View: {view.title}
                        </button>
                      )}
                    </For>
                  </div>
                </Show>
              </div>
            )}
          </For>
        </Show>
      </div>
    </div>
  );
}

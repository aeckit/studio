import { For, Show } from "solid-js";
import type { StudioStore } from "../lib/store";
import { IconRefresh } from "./Icons";

export function PluginsPanel(props: { store: StudioStore }) {
  return (
    <div class="left-body">
      <div class="panel-subbar">
        <span class="plugin-meta">.aeckit-studio.json</span>
        <button
          class="btn btn-icon"
          title="Refresh discovered plugins"
          aria-label="Refresh plugins"
          onClick={() => void props.store.refreshPlugins()}
        >
          <IconRefresh size={13} />
        </button>
      </div>

      <div class="plugins-scroll">
        <Show
          when={props.store.plugins().length > 0}
          fallback={
            <div class="chat-empty">
              <h4>No Plugins Discovered</h4>
              <p>
                Add plugins with an <code>aeckit-plugin.json</code> manifest under{" "}
                <code>~/.aeckit/plugins/</code>, <code>&lt;workspace&gt;/.studio-plugins/</code>, or
                pass <code>--plugin-dir</code> at launch.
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
                  <button
                    class={`btn ${plugin.enabled ? "btn-primary" : ""}`}
                    onClick={() => void props.store.togglePlugin(plugin.id, !plugin.enabled)}
                  >
                    {plugin.enabled ? "Enabled" : "Enable"}
                  </button>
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

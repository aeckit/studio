import { For, Show, createSignal } from "solid-js";
import {
  api,
  type PluginCommandSpec,
  type PluginInfo,
  type PluginLeftPanelSpec,
} from "../lib/api";
import type { StudioStore } from "../lib/store";
import { IconPlay } from "./Icons";

interface CommandOutput {
  commandLabel: string;
  ok: boolean;
  returncode?: number;
  stdout?: string;
  stderr?: string;
  json?: unknown;
  error?: string;
  ts: number;
}

export function DeclarativePluginPanel(props: {
  plugin: PluginInfo;
  panel: PluginLeftPanelSpec;
  store: StudioStore;
}) {
  const [values, setValues] = createSignal<Record<string, Record<string, unknown>>>({});
  const [runningCmdId, setRunningCmdId] = createSignal<string | null>(null);
  const [output, setOutput] = createSignal<CommandOutput | null>(null);

  const getFieldValue = (cmd: PluginCommandSpec, fieldName: string, fallback: unknown) => {
    const cmdVals = values()[cmd.id];
    if (cmdVals && fieldName in cmdVals) return cmdVals[fieldName];
    return fallback ?? "";
  };

  const setFieldValue = (cmdId: string, fieldName: string, val: unknown) => {
    setValues((prev) => ({
      ...prev,
      [cmdId]: {
        ...(prev[cmdId] ?? {}),
        [fieldName]: val,
      },
    }));
  };

  const buildPayload = (cmd: PluginCommandSpec): Record<string, unknown> => {
    const payload: Record<string, unknown> = {};
    for (const field of cmd.fields) {
      const raw = getFieldValue(cmd, field.name, field.default);
      if (field.type === "number") {
        payload[field.name] = raw === "" || raw === null ? null : Number(raw);
      } else if (field.type === "boolean") {
        payload[field.name] = Boolean(raw);
      } else {
        payload[field.name] = raw ?? "";
      }
    }
    return payload;
  };

  const runCommand = async (cmd: PluginCommandSpec) => {
    if (runningCmdId()) return;
    setRunningCmdId(cmd.id);
    try {
      const payload = buildPayload(cmd);
      const resp = await api.callPluginAction<unknown>(props.plugin.id, cmd.action, payload);
      const res = resp.result;

      if (res && typeof res === "object") {
        const obj = res as Record<string, unknown>;
        if (typeof obj.openFile === "string" && obj.openFile) {
          void props.store.openFile(obj.openFile);
        }
        if ("stdout" in obj || "stderr" in obj || "returncode" in obj) {
          const rc = typeof obj.returncode === "number" ? obj.returncode : 0;
          setOutput({
            commandLabel: cmd.label,
            ok: rc === 0,
            returncode: rc,
            stdout: typeof obj.stdout === "string" ? obj.stdout : "",
            stderr: typeof obj.stderr === "string" ? obj.stderr : "",
            ts: Date.now(),
          });
        } else {
          setOutput({
            commandLabel: cmd.label,
            ok: true,
            json: res,
            ts: Date.now(),
          });
        }
      } else {
        setOutput({
          commandLabel: cmd.label,
          ok: true,
          json: res,
          ts: Date.now(),
        });
      }
    } catch (err) {
      setOutput({
        commandLabel: cmd.label,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
        ts: Date.now(),
      });
    } finally {
      setRunningCmdId(null);
    }
  };

  const btnStyleClass = (style: PluginCommandSpec["style"]) => {
    if (style === "primary") return "btn-primary";
    if (style === "danger") return "btn-danger";
    return "";
  };

  return (
    <div class="left-body">
      <div class="decl-scroll">
        <For each={props.panel.sections}>
          {(section) => (
            <section class="decl-section">
              <div class="decl-section-title">{section.title}</div>

              <div class="decl-commands">
                <For each={section.commands}>
                  {(cmd) => {
                    const isRunning = () => runningCmdId() === cmd.id;
                    return (
                      <div class="decl-cmd-card">
                        <Show
                          when={cmd.fields.length > 0}
                          fallback={
                            <button
                              class={`btn decl-cmd-btn ${btnStyleClass(cmd.style)}`}
                              disabled={Boolean(runningCmdId())}
                              title={cmd.description ?? cmd.label}
                              onClick={() => void runCommand(cmd)}
                            >
                              <IconPlay size={11} />
                              <span>{isRunning() ? "Running…" : cmd.label}</span>
                            </button>
                          }
                        >
                          <div class="decl-cmd-head">
                            <span class="decl-cmd-label">{cmd.label}</span>
                            <Show when={cmd.description}>
                              <span class="plugin-meta">{cmd.description}</span>
                            </Show>
                          </div>

                          <div class="decl-fields">
                            <For each={cmd.fields}>
                              {(field) => (
                                <label class="decl-field">
                                  <span class="decl-field-label">{field.label}</span>
                                  <Show
                                    when={field.type === "select"}
                                    fallback={
                                      <Show
                                        when={field.type === "boolean"}
                                        fallback={
                                          <input
                                            class="inline-input"
                                            type={field.type === "number" ? "number" : "text"}
                                            placeholder={field.placeholder ?? ""}
                                            value={String(
                                              getFieldValue(cmd, field.name, field.default) ?? ""
                                            )}
                                            onInput={(e) =>
                                              setFieldValue(
                                                cmd.id,
                                                field.name,
                                                e.currentTarget.value
                                              )
                                            }
                                          />
                                        }
                                      >
                                        <input
                                          type="checkbox"
                                          checked={Boolean(
                                            getFieldValue(cmd, field.name, field.default)
                                          )}
                                          onChange={(e) =>
                                            setFieldValue(
                                              cmd.id,
                                              field.name,
                                              e.currentTarget.checked
                                            )
                                          }
                                        />
                                      </Show>
                                    }
                                  >
                                    <select
                                      class="select-compact"
                                      value={String(
                                        getFieldValue(
                                          cmd,
                                          field.name,
                                          field.default ?? field.options[0] ?? ""
                                        )
                                      )}
                                      onChange={(e) =>
                                        setFieldValue(cmd.id, field.name, e.currentTarget.value)
                                      }
                                    >
                                      <For each={field.options}>
                                        {(opt) => <option value={opt}>{opt}</option>}
                                      </For>
                                    </select>
                                  </Show>
                                </label>
                              )}
                            </For>
                          </div>

                          <button
                            class={`btn decl-cmd-btn ${btnStyleClass(cmd.style)}`}
                            disabled={Boolean(runningCmdId())}
                            onClick={() => void runCommand(cmd)}
                          >
                            <IconPlay size={11} />
                            <span>{isRunning() ? "Running…" : `Run ${cmd.label}`}</span>
                          </button>
                        </Show>
                      </div>
                    );
                  }}
                </For>
              </div>
            </section>
          )}
        </For>
      </div>

      <Show when={output()}>
        {(res) => (
          <div class={`decl-output ${res().ok ? "" : "error"}`}>
            <div class="decl-output-head">
              <span>
                {res().commandLabel}
                <Show when={res().returncode !== undefined}>
                  {" "}· exit {res().returncode}
                </Show>
              </span>
              <button class="btn-ghost" onClick={() => setOutput(null)} title="Clear output">
                ×
              </button>
            </div>
            <pre class="decl-output-body">
              {res().error
                ? res().error
                : res().json !== undefined
                  ? JSON.stringify(res().json, null, 2)
                  : [res().stdout, res().stderr].filter(Boolean).join("\n") || "(no output)"}
            </pre>
          </div>
        )}
      </Show>
    </div>
  );
}

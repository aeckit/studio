import { createEffect, onCleanup, onMount } from "solid-js";
import { EditorState, type Extension } from "@codemirror/state";
import {
  EditorView,
  drawSelection,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
} from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import {
  HighlightStyle,
  bracketMatching,
  foldGutter,
  foldKeymap,
  indentOnInput,
  syntaxHighlighting,
} from "@codemirror/language";
import { searchKeymap } from "@codemirror/search";
import { tags } from "@lezer/highlight";
import { json } from "@codemirror/lang-json";
import { markdown } from "@codemirror/lang-markdown";
import { python } from "@codemirror/lang-python";
import { javascript } from "@codemirror/lang-javascript";
import { html } from "@codemirror/lang-html";
import { css } from "@codemirror/lang-css";
import { xml } from "@codemirror/lang-xml";
import { yaml } from "@codemirror/lang-yaml";

const swissHighlight = HighlightStyle.define([
  { tag: [tags.keyword, tags.operatorKeyword], color: "var(--syn-keyword)", fontWeight: "600" },
  { tag: [tags.propertyName, tags.attributeName], color: "var(--syn-prop)", fontWeight: "500" },
  { tag: [tags.string, tags.special(tags.string)], color: "var(--syn-string)" },
  { tag: [tags.number, tags.bool, tags.null], color: "var(--syn-number)" },
  { tag: [tags.comment], color: "var(--syn-comment)", fontStyle: "italic" },
  { tag: [tags.heading], color: "var(--syn-heading)", fontWeight: "700" },
  { tag: [tags.typeName, tags.className], color: "var(--syn-type)" },
]);

function languageExtensionFor(path: string): Extension[] {
  const lower = path.toLowerCase();
  if (lower.endsWith(".json")) return [json()];
  if (lower.endsWith(".md") || lower.endsWith(".markdown")) return [markdown()];
  if (lower.endsWith(".py")) return [python()];
  if (lower.endsWith(".ts") || lower.endsWith(".tsx"))
    return [javascript({ typescript: true, jsx: lower.endsWith(".tsx") })];
  if (lower.endsWith(".js") || lower.endsWith(".jsx") || lower.endsWith(".mjs"))
    return [javascript({ jsx: lower.endsWith(".jsx") })];
  if (lower.endsWith(".html") || lower.endsWith(".htm")) return [html()];
  if (lower.endsWith(".css")) return [css()];
  if (lower.endsWith(".xml") || lower.endsWith(".svg")) return [xml()];
  if (lower.endsWith(".yaml") || lower.endsWith(".yml")) return [yaml()];
  return [];
}

export function CodeEditor(props: {
  path: string;
  value: string;
  onChange: (value: string) => void;
  onSave: () => void;
}) {
  let hostRef: HTMLDivElement | undefined;
  let view: EditorView | undefined;
  let currentPath = "";

  const mountEditor = (path: string, initialValue: string) => {
    view?.destroy();
    if (!hostRef) return;

    const saveKeymap = keymap.of([
      {
        key: "Mod-s",
        preventDefault: true,
        run: () => {
          props.onSave();
          return true;
        },
      },
    ]);

    const state = EditorState.create({
      doc: initialValue,
      extensions: [
        lineNumbers(),
        highlightActiveLineGutter(),
        highlightActiveLine(),
        history(),
        foldGutter(),
        drawSelection(),
        indentOnInput(),
        bracketMatching(),
        syntaxHighlighting(swissHighlight),
        ...languageExtensionFor(path),
        saveKeymap,
        keymap.of([...defaultKeymap, ...historyKeymap, ...foldKeymap, ...searchKeymap, indentWithTab]),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            props.onChange(update.state.doc.toString());
          }
        }),
      ],
    });

    view = new EditorView({ state, parent: hostRef });
    currentPath = path;
  };

  onMount(() => {
    mountEditor(props.path, props.value);
  });

  createEffect(() => {
    const nextPath = props.path;
    const nextVal = props.value;

    if (!view || nextPath !== currentPath) {
      mountEditor(nextPath, nextVal);
      return;
    }

    const currentDoc = view.state.doc.toString();
    if (nextVal !== currentDoc) {
      view.dispatch({
        changes: { from: 0, to: currentDoc.length, insert: nextVal },
      });
    }
  });

  onCleanup(() => {
    view?.destroy();
  });

  return <div class="editor-host" ref={hostRef} />;
}

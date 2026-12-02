import { loader } from "@monaco-editor/react";
import * as monaco from "monaco-editor";
import editorWorker from "monaco-editor/esm/vs/editor/editor.worker?worker";
import jsonWorker from "monaco-editor/esm/vs/language/json/json.worker?worker";
import cssWorker from "monaco-editor/esm/vs/language/css/css.worker?worker";
import htmlWorker from "monaco-editor/esm/vs/language/html/html.worker?worker";
import tsWorker from "monaco-editor/esm/vs/language/typescript/ts.worker?worker";

let initialized = false;

export const WORKBENCH_MONACO_THEME = "workbench-obsidian";
export const WORKBENCH_MONACO_PAPER_THEME = "workbench-paper";

export function getWorkbenchMonacoTheme(theme: "light" | "dark"): string {
  return theme === "dark" ? WORKBENCH_MONACO_THEME : WORKBENCH_MONACO_PAPER_THEME;
}

export function initMonaco(): void {
  if (initialized) return;
  initialized = true;

  (self as unknown as { MonacoEnvironment?: unknown }).MonacoEnvironment = {
    getWorker(_: string, label: string) {
      if (label === "json") return new jsonWorker();
      if (label === "css" || label === "scss" || label === "less") return new cssWorker();
      if (label === "html" || label === "handlebars" || label === "razor") return new htmlWorker();
      if (label === "typescript" || label === "javascript") return new tsWorker();
      return new editorWorker();
    },
  };

  loader.config({ monaco });

  monaco.editor.defineTheme(WORKBENCH_MONACO_THEME, {
    base: "vs-dark",
    inherit: true,
    rules: [
      { token: "comment", foreground: "5B6478", fontStyle: "italic" },
      { token: "keyword", foreground: "93B4FA" },
      { token: "string", foreground: "7EE0A6" },
      { token: "number", foreground: "F4B860" },
      { token: "type", foreground: "7DD3FC" },
      { token: "function", foreground: "C4B5FD" },
    ],
    colors: {
      "editor.background": "#0B0D11",
      "editor.foreground": "#E6E8EE",
      "editor.lineHighlightBackground": "#141821",
      "editor.selectionBackground": "#3B82F638",
      "editor.inactiveSelectionBackground": "#3B82F620",
      "editorCursor.foreground": "#3B82F6",
      "editorLineNumber.foreground": "#4A5264",
      "editorLineNumber.activeForeground": "#9AA2B1",
      "editorGutter.background": "#0B0D11",
      "editorIndentGuide.background1": "#FFFFFF0E",
      "editorIndentGuide.activeBackground1": "#FFFFFF20",
      "diffEditor.insertedTextBackground": "#22C55E1C",
      "diffEditor.insertedLineBackground": "#22C55E12",
      "diffEditor.removedTextBackground": "#EF44441F",
      "diffEditor.removedLineBackground": "#EF444414",
      "diffEditor.diagonalFill": "#FFFFFF0A",
      "scrollbarSlider.background": "#FFFFFF14",
      "scrollbarSlider.hoverBackground": "#FFFFFF24",
    },
  });

  monaco.editor.defineTheme(WORKBENCH_MONACO_PAPER_THEME, {
    base: "vs",
    inherit: true,
    rules: [
      { token: "comment", foreground: "7C86A6", fontStyle: "italic" },
      { token: "keyword", foreground: "1642F5", fontStyle: "bold" },
      { token: "string", foreground: "15803D" },
      { token: "number", foreground: "D85A0F" },
      { token: "type", foreground: "0F217A" },
      { token: "function", foreground: "5B21B6" },
    ],
    colors: {
      "editor.background": "#FCFBF7",
      "editor.foreground": "#162052",
      "editor.lineHighlightBackground": "#F0ECE1",
      "editor.selectionBackground": "#1642F524",
      "editor.inactiveSelectionBackground": "#1642F514",
      "editorCursor.foreground": "#1642F5",
      "editorLineNumber.foreground": "#8F99B8",
      "editorLineNumber.activeForeground": "#162052",
      "editorGutter.background": "#FAF8F2",
      "editorIndentGuide.background1": "#16205214",
      "editorIndentGuide.activeBackground1": "#16205230",
      "diffEditor.insertedTextBackground": "#15803D22",
      "diffEditor.insertedLineBackground": "#DCFCE799",
      "diffEditor.removedTextBackground": "#DC262622",
      "diffEditor.removedLineBackground": "#FEE2E299",
      "diffEditor.diagonalFill": "#16205212",
      "scrollbarSlider.background": "#16205220",
      "scrollbarSlider.hoverBackground": "#16205238",
    },
  });
}

export function inferLanguageFromPath(filePath: string): string {
  const lower = filePath.toLowerCase();
  const ext = lower.includes(".") ? lower.slice(lower.lastIndexOf(".") + 1) : "";
  switch (ext) {
    case "ts":
    case "tsx":
      return "typescript";
    case "js":
    case "jsx":
    case "mjs":
    case "cjs":
      return "javascript";
    case "json":
      return "json";
    case "css":
      return "css";
    case "scss":
      return "scss";
    case "html":
    case "htm":
      return "html";
    case "go":
      return "go";
    case "rs":
      return "rust";
    case "py":
      return "python";
    case "md":
    case "mdx":
      return "markdown";
    case "yml":
    case "yaml":
      return "yaml";
    case "sh":
    case "bash":
    case "zsh":
      return "shell";
    case "sql":
      return "sql";
    case "xml":
    case "svg":
      return "xml";
    case "dockerfile":
      return "dockerfile";
    default:
      if (lower.endsWith("dockerfile")) return "dockerfile";
      return "plaintext";
  }
}

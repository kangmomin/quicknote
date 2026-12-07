import { EditorView, WidgetType } from "@codemirror/view";
import { convertFileSrc } from "@tauri-apps/api/core";

let notesDir = "";
export function setNotesDir(dir: string) {
  notesDir = dir;
}

const isDark = () => window.matchMedia("(prefers-color-scheme: dark)").matches;

/** 위젯을 클릭하면 해당 위치로 커서를 옮겨 원문을 보여줌 */
function editOnClick(dom: HTMLElement, view: EditorView) {
  dom.addEventListener("mousedown", (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const pos = view.posAtDOM(dom);
    view.dispatch({ selection: { anchor: pos } });
    view.focus();
  });
}

// ---------- 무거운 라이브러리: 처음 필요할 때만 불러옴 (시작 속도 유지) ----------

type Katex = typeof import("katex").default;
let katex: Katex | null = null;
let katexLoading: Promise<Katex> | null = null;
function loadKatex() {
  katexLoading ??= Promise.all([import("katex"), import("katex/dist/katex.min.css")]).then(
    ([m]) => (katex = m.default),
  );
  return katexLoading;
}

type Mermaid = typeof import("mermaid").default;
let mermaidLoading: Promise<Mermaid> | null = null;
function loadMermaid() {
  mermaidLoading ??= import("mermaid").then((m) => {
    m.default.initialize({ startOnLoad: false, theme: isDark() ? "dark" : "default", securityLevel: "strict" });
    return m.default;
  });
  return mermaidLoading;
}
// 같은 다이어그램을 다시 그리지 않도록 결과 저장 (편집 중 깜빡임 방지)
const mermaidCache = new Map<string, string>();
let mermaidSeq = 0;

// ---------- 위젯 ----------

export class MathWidget extends WidgetType {
  constructor(readonly src: string, readonly display: boolean) {
    super();
  }
  eq(o: MathWidget) {
    return o.src === this.src && o.display === this.display;
  }
  toDOM(view: EditorView) {
    const el = document.createElement(this.display ? "div" : "span");
    el.className = this.display ? "cm-math-block" : "cm-math-inline";
    const render = (k: Katex) => {
      try {
        k.render(this.src, el, { displayMode: this.display, throwOnError: true });
      } catch (err) {
        el.textContent = `수식 오류: ${(err as Error).message}`;
        el.classList.add("cm-render-error");
      }
    };
    if (katex) render(katex);
    else {
      el.textContent = this.src;
      loadKatex().then((k) => {
        render(k);
        view.requestMeasure();
      });
    }
    editOnClick(el, view);
    return el;
  }
  ignoreEvent() {
    return false;
  }
}

export class MermaidWidget extends WidgetType {
  constructor(readonly src: string) {
    super();
  }
  eq(o: MermaidWidget) {
    return o.src === this.src;
  }
  get estimatedHeight() {
    return 200;
  }
  toDOM(view: EditorView) {
    const el = document.createElement("div");
    el.className = "cm-mermaid";
    const cached = mermaidCache.get(this.src);
    if (cached) el.innerHTML = cached;
    else {
      el.textContent = "다이어그램 그리는 중…";
      loadMermaid()
        .then((m) => m.render(`qn-mermaid-${++mermaidSeq}`, this.src))
        .then(({ svg }) => {
          mermaidCache.set(this.src, svg);
          el.innerHTML = svg;
        })
        .catch((err) => {
          el.textContent = `다이어그램 오류: ${err?.message ?? err}`;
          el.classList.add("cm-render-error");
        })
        .finally(() => view.requestMeasure());
    }
    editOnClick(el, view);
    return el;
  }
  ignoreEvent() {
    return false;
  }
}

function resolveImageSrc(src: string): string {
  if (/^(https?:|data:)/i.test(src)) return src;
  let path = src;
  try {
    path = decodeURI(src);
  } catch {
    /* 잘못된 % 인코딩이면 원문 사용 */
  }
  const isAbsolute = /^[a-zA-Z]:[\\/]/.test(path);
  const full = isAbsolute ? path : `${notesDir}\\${path.replace(/\//g, "\\")}`;
  return convertFileSrc(full);
}

export class ImageWidget extends WidgetType {
  constructor(readonly src: string, readonly alt: string) {
    super();
  }
  eq(o: ImageWidget) {
    return o.src === this.src && o.alt === this.alt;
  }
  toDOM(view: EditorView) {
    const img = document.createElement("img");
    img.className = "cm-image";
    img.src = resolveImageSrc(this.src);
    img.alt = this.alt;
    img.onload = () => view.requestMeasure();
    img.onerror = () => img.classList.add("cm-image-broken");
    editOnClick(img, view);
    return img;
  }
  ignoreEvent() {
    return false;
  }
}

export class CheckboxWidget extends WidgetType {
  constructor(readonly checked: boolean) {
    super();
  }
  eq(o: CheckboxWidget) {
    return o.checked === this.checked;
  }
  toDOM(view: EditorView) {
    const box = document.createElement("input");
    box.type = "checkbox";
    box.className = "cm-task";
    box.checked = this.checked;
    box.addEventListener("mousedown", (e) => {
      e.preventDefault();
      // posAtDOM = `[ ]` 시작 위치. 가운데 글자만 바꿈
      const pos = view.posAtDOM(box);
      view.dispatch({ changes: { from: pos + 1, to: pos + 2, insert: this.checked ? " " : "x" } });
    });
    return box;
  }
  ignoreEvent() {
    return true;
  }
}

export class BulletWidget extends WidgetType {
  eq() {
    return true;
  }
  toDOM() {
    const s = document.createElement("span");
    s.className = "cm-bullet";
    s.textContent = "•";
    return s;
  }
}

export class HrWidget extends WidgetType {
  eq() {
    return true;
  }
  toDOM() {
    const s = document.createElement("span");
    s.className = "cm-hr";
    return s;
  }
}

// ---------- 표 ----------

const escapeHtml = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** 표 칸 안의 간단한 인라인 서식만 처리 (코드, 굵게, 기울임, 취소선, 링크) */
function renderInline(md: string): string {
  const codes: string[] = [];
  let s = md.replace(/`([^`]+)`/g, (_, c) => `\u0000${codes.push(c) - 1}\u0000`);
  s = escapeHtml(s)
    .replace(/\*\*(.+?)\*\*|__(.+?)__/g, (_, a, b) => `<strong>${a ?? b}</strong>`)
    .replace(/\*(.+?)\*|_(.+?)_/g, (_, a, b) => `<em>${a ?? b}</em>`)
    .replace(/~~(.+?)~~/g, "<del>$1</del>")
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '<span class="cm-link">$1</span>');
  return s.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${escapeHtml(codes[+i])}</code>`);
}

function splitRow(line: string): string[] {
  let t = line.trim();
  if (t.startsWith("|")) t = t.slice(1);
  if (t.endsWith("|") && !t.endsWith("\\|")) t = t.slice(0, -1);
  return t.split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, "|"));
}

export class TableWidget extends WidgetType {
  constructor(readonly text: string) {
    super();
  }
  eq(o: TableWidget) {
    return o.text === this.text;
  }
  toDOM(view: EditorView) {
    const lines = this.text.split("\n").filter((l) => l.trim());
    const header = splitRow(lines[0] ?? "");
    const aligns = splitRow(lines[1] ?? "").map((c) =>
      c.startsWith(":") && c.endsWith(":") ? "center" : c.endsWith(":") ? "right" : "left",
    );
    const cell = (tag: string, c: string, i: number) =>
      `<${tag} style="text-align:${aligns[i] ?? "left"}">${renderInline(c)}</${tag}>`;
    const body = lines
      .slice(2)
      .map((l) => `<tr>${splitRow(l).map((c, i) => cell("td", c, i)).join("")}</tr>`)
      .join("");
    const wrap = document.createElement("div");
    wrap.className = "cm-table-wrap";
    wrap.innerHTML = `<table><thead><tr>${header.map((c, i) => cell("th", c, i)).join("")}</tr></thead><tbody>${body}</tbody></table>`;
    editOnClick(wrap, view);
    return wrap;
  }
  ignoreEvent() {
    return false;
  }
}

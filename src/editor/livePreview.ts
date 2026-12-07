import { EditorState, Range, StateField } from "@codemirror/state";
import { Decoration, DecorationSet, EditorView } from "@codemirror/view";
import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import type { SyntaxNode } from "@lezer/common";
import { openUrl } from "@tauri-apps/plugin-opener";
import { mathSource } from "./math";
import {
  BulletWidget,
  CheckboxWidget,
  HrWidget,
  ImageWidget,
  MathWidget,
  MermaidWidget,
  TableWidget,
} from "./widgets";

/*
 * 라이브 프리뷰 규칙 (Obsidian 방식)
 * - 커서가 있는 줄: markdown 원문 그대로 보여줌 (편집용)
 * - 나머지 줄: 기호(#, **, ` 등)를 숨기고 서식만 보여줌
 * - 여러 줄 블록(표, 수식, 다이어그램): 커서가 블록 안에 있으면 원문, 밖이면 렌더링
 * 블록 위젯은 줄 구조를 바꾸므로 ViewPlugin이 아닌 StateField로 만들어야 함 (CodeMirror 제약).
 */

const hide = Decoration.replace({});
const lineClass = (cls: string) => Decoration.line({ class: cls });
const markClass = (cls: string) => Decoration.mark({ class: cls });

function build(state: EditorState): DecorationSet {
  const doc = state.doc;
  // 노트는 보통 작으므로 전체를 파싱 (최대 100ms). 넘으면 현재까지의 트리 사용
  const tree = ensureSyntaxTree(state, doc.length, 100) ?? syntaxTree(state);
  const out: Range<Decoration>[] = [];

  const activeLines = new Set<number>();
  for (const r of state.selection.ranges) {
    const a = doc.lineAt(r.from).number;
    const b = doc.lineAt(r.to).number;
    for (let n = a; n <= b; n++) activeLines.add(n);
  }
  const lineActive = (pos: number) => activeLines.has(doc.lineAt(pos).number);
  const rangeActive = (from: number, to: number) => {
    const b = doc.lineAt(to).number;
    for (let n = doc.lineAt(from).number; n <= b; n++) if (activeLines.has(n)) return true;
    return false;
  };
  const cursorIn = (from: number, to: number) =>
    state.selection.ranges.some((r) => r.from <= to && r.to >= from);
  const text = (from: number, to: number) => doc.sliceString(from, to);
  // 기호 뒤 공백까지 함께 숨김 (예: "# ", "> ")
  const withSpace = (to: number) => (text(to, to + 1) === " " ? to + 1 : to);

  const eachLine = (from: number, to: number, cls: (i: number, last: boolean) => string) => {
    const first = doc.lineAt(from).number;
    const last = doc.lineAt(to).number;
    for (let n = first; n <= last; n++) out.push(lineClass(cls(n - first, n === last)).range(doc.line(n).from));
  };
  const blockReplace = (from: number, to: number, widget: Decoration) =>
    out.push(widget.range(doc.lineAt(from).from, doc.lineAt(to).to));
  const child = (node: SyntaxNode, name: string) => node.getChild(name);

  tree.iterate({
    enter(ref) {
      const { name, from, to } = ref;
      const node = ref.node;
      const parent = node.parent?.name;

      const heading = /^ATXHeading(\d)$/.exec(name) ?? /^SetextHeading(\d)$/.exec(name);
      if (heading) {
        out.push(lineClass(`cm-h cm-h${heading[1]}`).range(doc.lineAt(from).from));
        return;
      }

      switch (name) {
        case "HeaderMark":
          if (!lineActive(from)) out.push(hide.range(from, withSpace(to)));
          return;

        case "Emphasis":
          out.push(markClass("cm-em").range(from, to));
          return;
        case "StrongEmphasis":
          out.push(markClass("cm-strong").range(from, to));
          return;
        case "Strikethrough":
          out.push(markClass("cm-strike").range(from, to));
          return;
        case "InlineCode":
          out.push(markClass("cm-inline-code").range(from, to));
          return;
        case "EmphasisMark":
        case "StrikethroughMark":
          if (!lineActive(from)) out.push(hide.range(from, to));
          return;
        case "CodeMark":
          if (parent === "InlineCode" && !lineActive(from)) out.push(hide.range(from, to));
          return;

        case "Link": {
          const url = child(node, "URL");
          const href = url ? text(url.from, url.to) : "";
          if (lineActive(from)) return;
          out.push(
            Decoration.mark({ class: "cm-link", attributes: { "data-url": href, "data-rendered": "1" } }).range(from, to),
          );
          for (let c = node.firstChild; c; c = c.nextSibling) {
            if (c.name === "LinkMark" || c.name === "URL" || c.name === "LinkTitle") {
              // "[" 이후 텍스트는 남기고, "](url)" 부분은 통째로 숨김
              if (c.name === "LinkMark" && text(c.from, c.to) === "]") {
                out.push(hide.range(c.from, to));
                break;
              }
              out.push(hide.range(c.from, c.to));
            }
          }
          return false;
        }
        case "URL":
          // 본문에 그냥 적은 주소 (Link/Image 안의 URL은 위에서 처리)
          if (parent !== "Link" && parent !== "Image" && parent !== "LinkReference")
            out.push(Decoration.mark({ class: "cm-link", attributes: { "data-url": text(from, to) } }).range(from, to));
          return;

        case "Image": {
          if (lineActive(from)) return false;
          const url = child(node, "URL");
          const raw = text(from, to);
          const alt = /^!\[([^\]]*)\]/.exec(raw)?.[1] ?? "";
          if (url) out.push(Decoration.replace({ widget: new ImageWidget(text(url.from, url.to), alt) }).range(from, to));
          return false;
        }

        case "Blockquote":
          eachLine(from, to, () => "cm-quote");
          return;
        case "QuoteMark":
          if (!lineActive(from)) out.push(hide.range(from, withSpace(to)));
          return;

        case "ListMark": {
          if (lineActive(from)) return;
          const item = node.parent;
          const isTask = !!item?.getChild("Task");
          if (isTask) out.push(hide.range(from, withSpace(to)));
          else if (item?.parent?.name === "BulletList")
            out.push(Decoration.replace({ widget: new BulletWidget() }).range(from, to));
          return;
        }
        case "TaskMarker": {
          const checked = /x/i.test(text(from, to));
          if (!cursorIn(from, to))
            out.push(Decoration.replace({ widget: new CheckboxWidget(checked) }).range(from, to));
          if (checked && node.parent && to < node.parent.to)
            out.push(markClass("cm-task-done").range(to, node.parent.to));
          return;
        }

        case "HorizontalRule":
          if (!lineActive(from)) out.push(Decoration.replace({ widget: new HrWidget() }).range(from, to));
          return;

        case "FencedCode": {
          const info = child(node, "CodeInfo");
          const lang = info ? text(info.from, info.to).trim().toLowerCase() : "";
          const active = rangeActive(from, to);
          if (lang === "mermaid" && !active) {
            const code = child(node, "CodeText");
            const src = code ? text(code.from, code.to) : "";
            blockReplace(from, to, Decoration.replace({ widget: new MermaidWidget(src), block: true }));
            return false;
          }
          const lastIsFence = /^\s*(`{3,}|~{3,})\s*$/.test(doc.lineAt(to).text);
          eachLine(from, to, (i, last) => {
            const fence = i === 0 || (last && lastIsFence);
            return `cm-codeblock${fence ? " cm-fence" : ""}${fence && !active ? " cm-fence-quiet" : ""}`;
          });
          return false;
        }
        case "CodeBlock":
          eachLine(from, to, () => "cm-codeblock");
          return false;

        case "Table":
          if (!rangeActive(from, to)) {
            blockReplace(from, to, Decoration.replace({ widget: new TableWidget(text(from, to)), block: true }));
          } else {
            eachLine(from, to, () => "cm-table-raw");
          }
          return false;

        case "InlineMath":
          if (!cursorIn(from, to))
            out.push(Decoration.replace({ widget: new MathWidget(mathSource(text(from, to), false), false) }).range(from, to));
          return false;
        case "BlockMath":
          if (!rangeActive(from, to)) {
            const w = new MathWidget(mathSource(text(from, to), true), true);
            blockReplace(from, to, Decoration.replace({ widget: w, block: true }));
          } else {
            eachLine(from, to, () => "cm-math-raw");
          }
          return false;
      }
    },
  });

  return Decoration.set(out, true);
}

const previewField = StateField.define<DecorationSet>({
  create: build,
  update(deco, tr) {
    if (tr.docChanged || tr.selection || syntaxTree(tr.state) !== syntaxTree(tr.startState)) return build(tr.state);
    return deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});

/** 렌더링된 링크는 클릭, 원문 상태 링크는 Ctrl+클릭으로 브라우저에서 열기 */
const linkClick = EditorView.domEventHandlers({
  mousedown(e) {
    const el = (e.target as HTMLElement).closest<HTMLElement>("[data-url]");
    if (!el || e.button !== 0) return false;
    if (!e.ctrlKey && !el.dataset.rendered) return false;
    const url = el.dataset.url ?? "";
    if (!/^(https?:|mailto:)/i.test(url)) return false;
    e.preventDefault();
    openUrl(url).catch(console.error);
    return true;
  },
});

export const livePreview = [previewField, linkClick];

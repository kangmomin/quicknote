import type { MarkdownConfig } from "@lezer/markdown";

const DOLLAR = 36;
const BACKSLASH = 92;
const isSpace = (c: number) => c === 32 || c === 9 || c === 10 || c === -1;

/**
 * `$..$` 인라인 수식과 `$$..$$` 블록 수식을 markdown 문법 트리에 추가.
 * `$5 and $10` 같은 돈 표기를 수식으로 오인하지 않도록
 * 여는 `$` 뒤와 닫는 `$` 앞에 공백이 오면 수식으로 보지 않음 (Pandoc 규칙).
 */
export const mathExtension: MarkdownConfig = {
  defineNodes: [{ name: "InlineMath" }, { name: "BlockMath", block: true }],
  parseInline: [
    {
      name: "InlineMath",
      before: "Emphasis",
      parse(cx, next, pos) {
        if (next !== DOLLAR || cx.char(pos + 1) === DOLLAR || isSpace(cx.char(pos + 1))) return -1;
        for (let i = pos + 1; i < cx.end; i++) {
          const c = cx.char(i);
          if (c === BACKSLASH) {
            i++;
            continue;
          }
          if (c === DOLLAR) {
            if (isSpace(cx.char(i - 1)) || (cx.char(i + 1) >= 48 && cx.char(i + 1) <= 57)) return -1;
            return cx.addElement(cx.elt("InlineMath", pos, i + 1));
          }
        }
        return -1;
      },
    },
  ],
  parseBlock: [
    {
      name: "BlockMath",
      before: "FencedCode",
      parse(cx, line) {
        if (line.next !== DOLLAR || line.text.charCodeAt(line.pos + 1) !== DOLLAR) return false;
        const from = cx.lineStart + line.pos;
        let to = cx.lineStart + line.text.length;
        const rest = line.text.slice(line.pos + 2);
        // 한 줄짜리 $$x$$ 이면 바로 닫힘
        let closed = rest.trim().length > 2 && /\$\$\s*$/.test(rest);
        while (!closed && cx.nextLine()) {
          to = cx.lineStart + line.text.length;
          closed = /\$\$\s*$/.test(line.text);
        }
        cx.addElement(cx.elt("BlockMath", from, to));
        cx.nextLine();
        return true;
      },
    },
  ],
};

/** 노드 원문에서 `$`/`$$` 기호를 뺀 수식 본문 */
export function mathSource(text: string, block: boolean): string {
  const t = text.trim();
  return block ? t.replace(/^\$\$/, "").replace(/\$\$$/, "").trim() : t.slice(1, -1);
}

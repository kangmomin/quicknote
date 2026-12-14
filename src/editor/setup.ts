import { Compartment, EditorSelection, EditorState } from "@codemirror/state";
import { bumpGeneration } from "./generation";
import { EditorView, keymap, placeholder } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { search, searchKeymap } from "@codemirror/search";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { languages } from "@codemirror/language-data";
import { tags as t } from "@lezer/highlight";
import { mathExtension } from "./math";
import { livePreview } from "./livePreview";
import { imagePaste } from "./paste";

// 색상은 style.css 의 CSS 변수 사용 (다크/라이트 자동 전환)
const highlight = HighlightStyle.define([
  { tag: t.heading, fontWeight: "700" },
  { tag: t.emphasis, fontStyle: "italic" },
  { tag: t.strong, fontWeight: "700" },
  { tag: t.strikethrough, textDecoration: "line-through" },
  { tag: [t.link, t.url], color: "var(--link)" },
  { tag: [t.processingInstruction, t.contentSeparator, t.quote], color: "var(--muted)" },
  { tag: t.monospace, fontFamily: "var(--mono)" },
  // 코드 블록 안 문법 색상
  { tag: [t.keyword, t.controlKeyword, t.moduleKeyword, t.tagName], color: "var(--c-keyword)" },
  { tag: [t.string, t.special(t.string), t.regexp], color: "var(--c-string)" },
  { tag: [t.comment, t.lineComment, t.blockComment], color: "var(--c-comment)", fontStyle: "italic" },
  { tag: [t.number, t.bool, t.null, t.atom], color: "var(--c-number)" },
  { tag: [t.function(t.variableName), t.function(t.propertyName)], color: "var(--c-function)" },
  { tag: [t.typeName, t.className, t.namespace], color: "var(--c-type)" },
  { tag: [t.propertyName, t.attributeName], color: "var(--c-property)" },
  { tag: [t.operator, t.meta], color: "var(--muted)" },
]);

// Ctrl+F 찾기 창 글자 (CodeMirror 기본값은 영어)
const koPhrases = EditorState.phrases.of({
  Find: "찾기",
  Replace: "바꿀 내용",
  next: "다음",
  previous: "이전",
  all: "모두",
  "match case": "대소문자",
  regexp: "정규식",
  "by word": "단어 단위",
  replace: "바꾸기",
  "replace all": "모두 바꾸기",
  close: "닫기",
  "current match": "현재",
  "on line": "줄",
});

const preview = new Compartment();
const previewExt = (on: boolean) => (on ? livePreview : []);

function extensions(onChange: () => void, previewOn: boolean) {
  return [
    koPhrases,
    history(),
    search({ top: true }),
    keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap, indentWithTab]),
    // markdownLanguage = CommonMark + GFM(표, 체크박스, 취소선, 자동 링크)
    markdown({ base: markdownLanguage, codeLanguages: languages, extensions: [mathExtension] }),
    syntaxHighlighting(highlight),
    EditorView.lineWrapping,
    placeholder("그냥 적으세요…"),
    preview.of(previewExt(previewOn)),
    imagePaste,
    EditorView.updateListener.of((u) => {
      if (u.docChanged) onChange();
    }),
  ];
}

const lock = new Compartment();
const lockExt = (locked: boolean) => [EditorView.editable.of(!locked), EditorState.readOnly.of(locked)];

export function createEditor(parent: HTMLElement, onChange: () => void) {
  let previewOn = true;
  // setDoc 이 새 상태를 만들면 Compartment 가 처음 값으로 돌아감. 그래서 매번 현재 값으로 다시 만듦
  const exts = () => [lock.of(lockExt(false)), extensions(onChange, previewOn)];
  const view = new EditorView({ parent, state: EditorState.create({ extensions: exts() }) });

  /** 라이브 프리뷰 켜기/끄기. 끄면 markdown 기호가 그대로 보임 (문법 색상은 유지) */
  const setPreview = (on: boolean) => {
    previewOn = on;
    view.dispatch({ effects: preview.reconfigure(previewExt(on)) });
  };

  /** 노트를 바꾸는 동안 입력을 막음 (그 사이 입력이 사라지는 것 방지) */
  const setLocked = (locked: boolean) => view.dispatch({ effects: lock.reconfigure(lockExt(locked)) });

  /** 노트 교체. 새 상태로 만들어 이전 노트의 실행 취소 기록이 섞이지 않게 함. 잠금도 풀림 */
  const setDoc = (text: string) => {
    bumpGeneration();
    view.setState(
      EditorState.create({ doc: text, extensions: exts(), selection: EditorSelection.cursor(text.length) }),
    );
    view.dispatch({ effects: EditorView.scrollIntoView(text.length, { y: "center" }) });
  };
  return { view, setDoc, setLocked, setPreview };
}

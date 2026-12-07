import { EditorView } from "@codemirror/view";
import { api, timestamp } from "../api";
import { toast } from "../ui/toast";
import { docGeneration } from "./generation";

const SUPPORTED: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/bmp": "bmp",
};

async function insertImages(view: EditorView, files: File[]) {
  const startGen = docGeneration();
  const links: string[] = [];
  for (const [i, file] of files.entries()) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    // 같은 초에 여러 장이어도 Rust 쪽에서 번호를 붙여 이름 충돌을 막음
    const base = `img-${timestamp(true)}${files.length > 1 ? `-${i + 1}` : ""}`;
    links.push(`![](${await api.saveImage(bytes, base, SUPPORTED[file.type])})`);
  }
  // 저장하는 동안 다른 노트로 바뀌었으면 링크를 넣지 않음 (엉뚱한 노트에 들어가는 것 방지)
  if (docGeneration() !== startGen) {
    toast("노트가 바뀌어서 이미지 링크를 넣지 않았습니다 (파일은 assets 에 저장됨)");
    return;
  }
  // 커서 앞에 글자가 있으면 새 줄에 넣음 (이미지가 문장 중간에 끼지 않게)
  const head = view.state.selection.main.from;
  const before = view.state.doc.lineAt(head).text.slice(0, head - view.state.doc.lineAt(head).from);
  view.dispatch(view.state.replaceSelection((before.trim() ? "\n" : "") + links.join("\n")));
}

/** 클립보드 이미지를 노트 폴더의 assets 에 저장하고 링크를 넣음 */
export const imagePaste = EditorView.domEventHandlers({
  paste(e, view) {
    const files = Array.from(e.clipboardData?.files ?? []).filter((f) => f.type in SUPPORTED);
    if (!files.length) return false;
    e.preventDefault();
    insertImages(view, files).catch((err) => toast(`이미지 저장 실패: ${err}`));
    return true;
  },
});

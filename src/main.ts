import "./style.css";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { ask, open as openDialog } from "@tauri-apps/plugin-dialog";
import { api, timestamp } from "./api";
import { createEditor } from "./editor/setup";
import { setNotesDir } from "./editor/widgets";
import { createSidebar } from "./ui/sidebar";
import { createQuickOpen } from "./ui/quickOpen";
import { toast } from "./ui/toast";
import { installIfReady, installNow, startUpdateCheck } from "./updater";

const SAVE_DELAY = 500;
const appWindow = getCurrentWindow();

let current: string | null = null;
let notesDir = "";
let dirty = false;
let saveTimer: number | undefined;
let saving: Promise<unknown> = Promise.resolve();

let rawMode = false;

const { view, setDoc, setLocked, setPreview } = createEditor(document.getElementById("editor")!, scheduleSave);

// ---------- 작업 순서 보장 ----------

/*
 * 노트 열기/만들기/이름 변경/삭제/폴더 변경은 모두 이 큐에서 하나씩 실행.
 * 동시에 실행되면 엉뚱한 노트가 열리거나, 열린 노트가 "빈 노트"로 지워질 수 있음.
 */
let ops: Promise<unknown> = Promise.resolve();
function exclusive<A extends unknown[]>(fn: (...args: A) => Promise<void>) {
  return (...args: A): Promise<void> => {
    const run = ops.then(() => fn(...args)).catch((err) => toast(`오류: ${err}`));
    ops = run;
    return run;
  };
}

// ---------- 저장 ----------

function scheduleSave() {
  dirty = true;
  clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => flushSave(), SAVE_DELAY);
  updateTitle();
}

/** 대기 중인 내용을 바로 저장. 저장은 순서대로 하나씩 실행. 실패하면 false */
function flushSave(): Promise<boolean> {
  clearTimeout(saveTimer);
  const run = saving.then(async () => {
    if (!dirty || !current) return true;
    dirty = false;
    try {
      await api.writeNote(current, view.state.doc.toString());
      sidebar.refresh();
      return true;
    } catch (err) {
      dirty = true;
      toast(`저장 실패: ${err}`);
      return false;
    }
  });
  saving = run;
  return run;
}

function updateTitle() {
  const first = view.state.doc
    .toString()
    .split("\n")
    .map((l) => l.replace(/^#+\s*/, "").trim())
    .find(Boolean);
  appWindow.setTitle(`${first ?? "새 노트"} — QuickNote`).catch(() => {});
}

// ---------- 내부 단계 (큐 안에서만 호출) ----------

/** 입력을 막고 현재 노트를 저장. 저장 실패면 잠금을 풀고 false (작업 중단) */
async function leaveCurrent(): Promise<boolean> {
  setLocked(true);
  if (await flushSave()) return true;
  setLocked(false);
  return false;
}

/** 노트로 교체. 호출 전에 leaveCurrent 가 성공해야 함 */
async function switchTo(name: string): Promise<boolean> {
  let text: string;
  try {
    text = await api.readNote(name);
  } catch (err) {
    toast(`노트를 열 수 없음: ${err}`);
    setLocked(false);
    return false;
  }
  const prev = current;
  current = name;
  dirty = false;
  setDoc(text); // 잠금도 풀림
  updateTitle();
  sidebar.setActive(name);
  view.focus();
  api.setLastNote(name).catch(console.error);
  // 만들고 아무것도 안 쓴 노트는 남기지 않음
  if (prev && prev !== name && (await api.removeIfEmpty(prev).catch(() => false))) sidebar.refresh();
  return true;
}

async function createAndSwitch(initial = "") {
  try {
    const name = await api.createNote(timestamp());
    if (initial) await api.writeNote(name, initial);
    await switchTo(name);
  } catch (err) {
    toast(`새 노트를 만들 수 없음: ${err}`);
    setLocked(false);
  }
  sidebar.refresh();
}

async function openNewestOrNew() {
  const notes = await api.listNotes().catch(() => []);
  if (!notes.length || !(await switchTo(notes[0].name))) await createAndSwitch();
}

// ---------- 사용자 동작 ----------

const openNote = exclusive(async (name: string) => {
  if (name === current) return view.focus();
  if (await leaveCurrent()) await switchTo(name);
});

const newNote = exclusive(async (initial: string = "") => {
  if (await leaveCurrent()) await createAndSwitch(initial);
});

const renameNote = exclusive(async (name: string, newBase: string) => {
  if (!(await flushSave())) return;
  try {
    const renamed = await api.renameNote(name, newBase);
    if (current === name) {
      current = renamed;
      api.setLastNote(renamed).catch(console.error);
    }
    sidebar.setActive(current);
  } catch (err) {
    toast(`이름을 바꿀 수 없음: ${err}`);
  }
});

/** 노트를 휴지통으로 보냄. 현재 노트면 가장 최근에 수정한 다른 노트를 엶 */
async function trashNote(name: string) {
  if (name === current) {
    // 지울 노트이므로 저장하지 않음. 진행 중인 저장은 끝까지 기다려야 파일이 다시 생기지 않음
    setLocked(true);
    clearTimeout(saveTimer);
    dirty = false;
    await saving;
  }
  try {
    await api.deleteNote(name);
  } catch (err) {
    toast(`삭제 실패: ${err}`);
    if (name === current) setLocked(false);
    return;
  }
  if (name === current) {
    current = null;
    await openNewestOrNew();
  }
  sidebar.refresh();
}

const removeNote = exclusive(trashNote);

const trashCurrent = exclusive(async (name: string, dir: string, confirmed: boolean) => {
  // 키를 누른 뒤 노트나 폴더가 바뀌었으면 엉뚱한 파일을 지우지 않게 중단
  if (current !== name || notesDir !== dir) return;
  // 휴지통에서 복구했을 때 마지막 입력까지 들어 있도록 먼저 저장. 저장 실패면 지우지 않음
  if (!(await leaveCurrent())) return;
  // 확인을 건너뛴 경우, 큐에서 기다리는 동안 글이 생겼으면 지우지 않음 (저장된 파일 기준)
  if (!confirmed && (await api.readNote(name).catch(() => "?")).trim()) {
    setLocked(false);
    toast("노트에 내용이 있어서 닫지 않았습니다. 다시 시도하세요.");
    return;
  }
  await trashNote(name);
});

/** Ctrl+W: 현재 노트를 휴지통으로 보냄. 빈 노트는 바로, 내용이 있으면 확인 후 */
let closeAsking = false;
async function closeNote() {
  if (closeAsking || !current) return;
  const name = current;
  const dir = notesDir;
  const hasText = !!view.state.doc.toString().trim();
  if (hasText) {
    closeAsking = true;
    const ok = await ask("이 노트를 휴지통으로 보낼까요?", { title: "QuickNote", kind: "warning" }).finally(
      () => (closeAsking = false),
    );
    if (!ok) return;
  }
  await trashCurrent(name, dir, hasText);
}

async function deleteNote(name: string) {
  const ok = await ask("이 노트를 휴지통으로 보낼까요?", { title: "QuickNote", kind: "warning" });
  if (ok) await removeNote(name);
}

const switchFolder = exclusive(async (dir: string) => {
  if (!(await leaveCurrent())) return;
  const prev = current;
  try {
    const cfg = await api.setNotesDir(dir);
    // 이전 폴더의 빈 노트 정리는 폴더를 바꾸기 전에 해야 하지만, 실패해도 큰 문제는 아님
    if (prev) await api.removeIfEmpty(prev).catch(() => false);
    notesDir = cfg.notesDir;
    setNotesDir(notesDir);
    current = null;
    await openNewestOrNew();
    sidebar.refresh();
  } catch (err) {
    toast(`폴더를 바꿀 수 없음: ${err}`);
    setLocked(false);
  }
});

async function changeFolder() {
  const dir = await openDialog({ directory: true, defaultPath: notesDir, title: "노트 폴더 선택" });
  if (typeof dir === "string" && dir !== notesDir) await switchFolder(dir);
}

function toggleSidebar() {
  const open = !sidebar.isOpen();
  sidebar.setOpen(open);
  api.setSidebarOpen(open).catch(console.error);
  if (!open) view.focus();
}

function toggleMarkdown() {
  rawMode = !rawMode;
  setPreview(!rawMode);
  api.setRawMode(rawMode).catch(console.error);
  toast(rawMode ? "Markdown 끔" : "Markdown 켬");
}

const sidebar = createSidebar(document.getElementById("sidebar")!, {
  open: (name) => openNote(name),
  newNote: () => newNote(),
  rename: renameNote,
  remove: deleteNote,
  changeFolder,
});

const quickOpen = createQuickOpen({
  open: (name) => openNote(name),
  createWithTitle: (title) => newNote(`# ${title}\n\n`),
  close: () => view.focus(),
});

// ---------- 단축키 ----------

// capture 단계에서 받아야 편집기보다 먼저 처리됨
window.addEventListener(
  "keydown",
  (e) => {
    if (!e.ctrlKey || e.altKey) return;
    const handlers: Record<string, () => void> = e.shiftKey
      ? { m: toggleMarkdown }
      : {
          n: () => newNote(),
          t: () => newNote(), // 탭 기능은 없음. Ctrl+N 과 같음
          // 노트를 지우는 키이므로 누르고 있을 때의 반복 입력과 검색 창이 열린 상태는 무시
          w: () => void (!e.repeat && !quickOpen.isOpen() && closeNote()),
          p: () => quickOpen.show(),
          b: toggleSidebar,
        };
    const handler = handlers[e.key.toLowerCase()];
    if (handler) {
      e.preventDefault();
      e.stopPropagation();
      handler();
    }
  },
  true,
);

document.getElementById("toggle-sidebar")!.addEventListener("click", toggleSidebar);

// 창을 닫기 전에 저장. 저장이 실패하면 닫지 않음 (글이 사라지는 것 방지)
appWindow.onCloseRequested(async (e) => {
  if (!(await flushSave())) {
    e.preventDefault();
    toast("저장하지 못해서 창을 닫지 않았습니다. 다시 시도하세요.");
    return;
  }
  await installIfReady();
});

const updateBtn = document.getElementById("update-btn") as HTMLButtonElement;

startUpdateCheck((version) => {
  // null = 받아둔 업데이트가 취소됨
  if (!version) return void (updateBtn.hidden = true);
  updateBtn.textContent = `↻ v${version} 업데이트`;
  updateBtn.hidden = false;
  toast(`새 버전 v${version} 준비됨. 버튼을 누르거나 앱을 닫으면 설치됩니다.`);
});

/*
 * 설치가 시작되면 앱이 바로 끝남. 그래서 입력을 막고 저장한 뒤에 설치.
 * 저장 실패면 설치하지 않음 (글이 사라지는 것 방지).
 */
const updateNow = exclusive(async () => {
  if (!(await leaveCurrent())) {
    toast("저장하지 못해서 업데이트를 설치하지 않았습니다. 다시 시도하세요.");
    return;
  }
  try {
    await installNow();
  } catch (err) {
    toast(`업데이트 설치 실패: ${err}`);
  }
  setLocked(false); // 여기까지 왔으면 앱이 끝나지 않은 것
});

updateBtn.addEventListener("click", async () => {
  updateBtn.disabled = true;
  await updateNow();
  updateBtn.disabled = false;
});

// ---------- 시작 ----------

const start = exclusive(async () => {
  setLocked(true);
  const cfg = await api.getConfig();
  notesDir = cfg.notesDir;
  setNotesDir(notesDir);
  sidebar.setOpen(cfg.sidebarOpen);
  rawMode = cfg.rawMode;
  setPreview(!rawMode);
  if (cfg.lastNote && (await switchTo(cfg.lastNote))) return;
  setLocked(true);
  await createAndSwitch();
});

start();

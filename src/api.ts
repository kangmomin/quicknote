import { invoke } from "@tauri-apps/api/core";

export interface Config {
  notesDir: string;
  lastNote: string | null;
  sidebarOpen: boolean;
  /** true 면 라이브 프리뷰 끔 (markdown 기호 그대로 표시) */
  rawMode: boolean;
}

export interface NoteMeta {
  name: string;
  title: string;
  mtime: number;
}

export const api = {
  getConfig: () => invoke<Config>("get_config"),
  setLastNote: (name: string | null) => invoke<void>("set_last_note", { name }),
  setSidebarOpen: (open: boolean) => invoke<void>("set_sidebar_open", { open }),
  setRawMode: (raw: boolean) => invoke<void>("set_raw_mode", { raw }),
  setNotesDir: (dir: string) => invoke<Config>("set_notes_dir", { dir }),
  listNotes: () => invoke<NoteMeta[]>("list_notes"),
  searchNotes: (query: string) => invoke<NoteMeta[]>("search_notes", { query }),
  readNote: (name: string) => invoke<string>("read_note", { name }),
  writeNote: (name: string, content: string) => invoke<void>("write_note", { name, content }),
  createNote: (base: string) => invoke<string>("create_note", { base }),
  renameNote: (name: string, newBase: string) => invoke<string>("rename_note", { name, newBase }),
  deleteNote: (name: string) => invoke<void>("delete_note", { name }),
  removeIfEmpty: (name: string) => invoke<boolean>("remove_if_empty", { name }),
  saveImage: (bytes: Uint8Array, base: string, ext: string) =>
    invoke<string>("save_image", bytes, { headers: { "x-name": base, "x-ext": ext } }),
};

/** 파일 이름용 시각: 2026-12-07_1430 */
export function timestamp(withSeconds = false): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  const base = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}`;
  return withSeconds ? `${base}${p(d.getSeconds())}` : base;
}

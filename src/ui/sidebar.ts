import { api, NoteMeta } from "../api";

export interface SidebarActions {
  open(name: string): void;
  newNote(): void;
  rename(name: string, newBase: string): Promise<void>;
  remove(name: string): Promise<void>;
  changeFolder(): void;
}

function relativeTime(ms: number): string {
  const diff = (Date.now() - ms) / 1000;
  if (diff < 60) return "방금";
  if (diff < 3600) return `${Math.floor(diff / 60)}분 전`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}시간 전`;
  const d = new Date(ms);
  return `${d.getFullYear()}.${d.getMonth() + 1}.${d.getDate()}`;
}

export function createSidebar(root: HTMLElement, actions: SidebarActions) {
  root.innerHTML = `
    <div class="sb-head">
      <button class="sb-btn" data-act="new" title="새 노트 (Ctrl+N)">＋ 새 노트</button>
      <button class="sb-btn icon" data-act="folder" title="노트 폴더 바꾸기">📁</button>
    </div>
    <ul class="sb-list"></ul>`;
  const list = root.querySelector<HTMLUListElement>(".sb-list")!;
  const menu = document.createElement("div");
  menu.className = "ctx-menu";
  menu.innerHTML = `<button data-act="rename">이름 바꾸기</button><button data-act="delete">휴지통으로</button>`;
  document.body.append(menu);

  let active: string | null = null;
  let menuTarget: string | null = null;
  let loading: Promise<void> | null = null;

  root.querySelector('[data-act="new"]')!.addEventListener("click", () => actions.newNote());
  root.querySelector('[data-act="folder"]')!.addEventListener("click", () => actions.changeFolder());

  const hideMenu = () => menu.classList.remove("show");
  document.addEventListener("mousedown", (e) => {
    if (!menu.contains(e.target as Node)) hideMenu();
  });

  menu.addEventListener("click", async (e) => {
    const act = (e.target as HTMLElement).dataset.act;
    const name = menuTarget;
    hideMenu();
    if (!name) return;
    if (act === "delete") await actions.remove(name);
    if (act === "rename") startRename(name);
  });

  function startRename(name: string) {
    const li = list.querySelector<HTMLLIElement>(`li[data-name="${CSS.escape(name)}"]`);
    if (!li) return;
    const input = document.createElement("input");
    input.className = "sb-rename";
    input.value = name.replace(/\.md$/i, "");
    li.replaceChildren(input);
    input.focus();
    input.select();
    let done = false;
    const finish = async (save: boolean) => {
      if (done) return;
      done = true;
      if (save && input.value.trim()) await actions.rename(name, input.value.trim());
      refresh();
    };
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") finish(true);
      if (e.key === "Escape") finish(false);
      e.stopPropagation();
    });
    input.addEventListener("blur", () => finish(true));
  }

  function render(notes: NoteMeta[]) {
    list.replaceChildren(
      ...notes.map((n) => {
        const li = document.createElement("li");
        li.dataset.name = n.name;
        li.className = n.name === active ? "active" : "";
        const title = document.createElement("div");
        title.className = "sb-title";
        title.textContent = n.title;
        const sub = document.createElement("div");
        sub.className = "sb-sub";
        sub.textContent = relativeTime(n.mtime);
        li.append(title, sub);
        li.addEventListener("click", () => actions.open(n.name));
        li.addEventListener("contextmenu", (e) => {
          e.preventDefault();
          menuTarget = n.name;
          menu.style.left = `${e.clientX}px`;
          menu.style.top = `${e.clientY}px`;
          menu.classList.add("show");
        });
        return li;
      }),
    );
  }

  /** 목록 다시 읽기. 이미 읽는 중이면 끝난 뒤 한 번만 더 읽음 */
  let again = false;
  function refresh(): Promise<void> {
    if (!root.classList.contains("open")) return Promise.resolve();
    if (loading) {
      again = true;
      return loading;
    }
    loading = api
      .listNotes()
      .then(render)
      .catch(console.error)
      .finally(() => {
        loading = null;
        if (again) {
          again = false;
          refresh();
        }
      });
    return loading;
  }

  return {
    refresh,
    setActive(name: string | null) {
      active = name;
      list.querySelectorAll("li").forEach((li) => li.classList.toggle("active", li.dataset.name === name));
    },
    isOpen: () => root.classList.contains("open"),
    setOpen(open: boolean) {
      root.classList.toggle("open", open);
      if (open) refresh();
    },
  };
}

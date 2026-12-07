import { api, NoteMeta } from "../api";

export interface QuickOpenActions {
  open(name: string): void;
  /** 검색 결과가 없을 때 Enter → 입력한 글을 제목으로 새 노트 */
  createWithTitle(title: string): void;
  close(): void;
}

export function createQuickOpen(actions: QuickOpenActions) {
  const overlay = document.createElement("div");
  overlay.className = "qo-overlay";
  overlay.innerHTML = `
    <div class="qo-box">
      <input class="qo-input" placeholder="노트 검색 (제목, 내용) · Enter 열기 · 결과 없으면 새 노트" />
      <ul class="qo-list"></ul>
    </div>`;
  document.body.append(overlay);
  const input = overlay.querySelector<HTMLInputElement>(".qo-input")!;
  const list = overlay.querySelector<HTMLUListElement>(".qo-list")!;

  let results: NoteMeta[] = [];
  let selected = 0;
  let timer: number | undefined;
  let seq = 0;

  function render() {
    if (!results.length) {
      const q = input.value.trim();
      list.replaceChildren();
      if (q) {
        const li = document.createElement("li");
        li.className = "qo-empty";
        li.textContent = `Enter → 새 노트 "${q}"`;
        list.append(li);
      }
      return;
    }
    list.replaceChildren(
      ...results.slice(0, 50).map((n, i) => {
        const li = document.createElement("li");
        li.className = i === selected ? "selected" : "";
        li.textContent = n.title;
        const sub = document.createElement("span");
        sub.className = "qo-file";
        sub.textContent = n.name;
        li.append(sub);
        li.addEventListener("mousedown", (e) => {
          e.preventDefault();
          pick(i);
        });
        return li;
      }),
    );
    list.querySelector(".selected")?.scrollIntoView({ block: "nearest" });
  }

  async function search() {
    const my = ++seq;
    const r = await api.searchNotes(input.value).catch(() => []);
    if (my !== seq) return; // 늦게 도착한 이전 결과는 버림
    results = r;
    selected = 0;
    render();
  }

  function pick(i: number) {
    const note = results[i];
    hide();
    if (note) actions.open(note.name);
  }

  function hide() {
    overlay.classList.remove("show");
  }

  input.addEventListener("input", () => {
    clearTimeout(timer);
    timer = window.setTimeout(search, 80);
  });
  input.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!results.length) return;
      const max = Math.min(results.length, 50);
      selected = (selected + (e.key === "ArrowDown" ? 1 : -1) + max) % max;
      render();
    } else if (e.key === "Enter") {
      e.preventDefault();
      const q = input.value.trim();
      if (results.length) pick(selected);
      else if (q) {
        hide();
        actions.createWithTitle(q);
      }
    } else if (e.key === "Escape") {
      hide();
      actions.close();
    }
  });
  overlay.addEventListener("mousedown", (e) => {
    if (e.target === overlay) {
      hide();
      actions.close();
    }
  });

  return {
    show() {
      overlay.classList.add("show");
      input.value = "";
      input.focus();
      search();
    },
    isOpen: () => overlay.classList.contains("show"),
  };
}

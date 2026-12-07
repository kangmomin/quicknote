let timer: number | undefined;

/** 화면 아래에 잠깐 보이는 알림 */
export function toast(message: string) {
  let el = document.getElementById("toast");
  if (!el) {
    el = document.createElement("div");
    el.id = "toast";
    document.body.append(el);
  }
  el.textContent = message;
  el.classList.add("show");
  clearTimeout(timer);
  timer = window.setTimeout(() => el!.classList.remove("show"), 3500);
}

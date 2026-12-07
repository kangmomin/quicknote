import { check, type Update } from "@tauri-apps/plugin-updater";

/*
 * 조용한 자동 업데이트:
 * 켤 때 새 버전을 확인해서 미리 받아두고, 앱을 닫을 때 설치한다.
 * 글을 쓰는 중에 앱이 재시작되지 않게 하려고 설치를 닫는 시점으로 미룸.
 */

const CHECK_DELAY = 5000; // 시작 직후에는 노트 열기를 먼저 하도록 잠시 기다림

let ready: Update | null = null;

export function startUpdateCheck() {
  // 개발 실행에서는 확인하지 않음
  if (import.meta.env.DEV) return;
  window.setTimeout(async () => {
    try {
      const update = await check();
      if (!update) return;
      await update.download();
      ready = update;
    } catch (err) {
      // 오프라인 등. 사용자를 방해하지 않고 다음 실행에서 다시 시도
      console.warn("업데이트 확인 실패:", err);
    }
  }, CHECK_DELAY);
}

/** 받아둔 업데이트가 있으면 설치. Windows 에서는 설치 프로그램이 앱을 끝냄 */
export async function installIfReady(): Promise<void> {
  if (!ready) return;
  try {
    // 사용자가 닫으려던 것이므로 설치 후 다시 켜지 않음
    await ready.install({ restartAfterInstall: false });
  } catch (err) {
    console.warn("업데이트 설치 실패:", err);
  }
}

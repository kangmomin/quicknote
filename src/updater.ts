import { check, type Update } from "@tauri-apps/plugin-updater";

/*
 * 조용한 자동 업데이트:
 * 새 버전을 확인해서 미리 받아두고, 앱을 닫을 때 설치한다.
 * 글을 쓰는 중에 앱이 재시작되지 않게 하려고 설치를 닫는 시점으로 미룸.
 * 받아둔 뒤에는 onReady 로 알려서, 사용자가 원하면 바로 설치할 수 있게 한다.
 */

const CHECK_DELAY = 5000; // 시작 직후에는 노트 열기를 먼저 하도록 잠시 기다림
const CHECK_INTERVAL = 3 * 60 * 60 * 1000; // 앱을 오래 켜 두는 경우를 위해 3시간마다 다시 확인
const CHECK_TIMEOUT = 30 * 1000;
const DOWNLOAD_TIMEOUT = 10 * 60 * 1000;

let ready: Update | null = null;
let checking = false;
let installing: Promise<void> | null = null;

/** Update 는 Rust 쪽 자원(받은 설치 파일 포함)을 잡고 있으므로 안 쓰는 것은 풀어 줌 */
const release = (u: Update) => u.close().catch(() => {});

async function checkOnce(onReady: (version: string | null) => void) {
  if (checking || installing) return; // 느린 다운로드 중에 다음 확인이 겹치지 않게 함
  checking = true;
  let update: Update | null = null;
  try {
    // 제한 시간이 없으면 응답이 멈춘 연결 때문에 checking 이 계속 true 로 남아 다음 확인이 모두 건너뛰어짐
    update = await check({ timeout: CHECK_TIMEOUT });
    if (!update) {
      // 서버가 "새 버전 없음" 이라고 답함. 받아둔 것이 있으면 취소된 릴리즈이므로 설치하지 않음
      if (ready) {
        release(ready);
        ready = null;
        onReady(null);
      }
      return;
    }
    if (update.version === ready?.version) return void release(update);
    await update.download(undefined, { timeout: DOWNLOAD_TIMEOUT });
    // 다운로드 중에 설치가 시작됐으면 설치 중인 것을 건드리지 않음
    if (installing) return void release(update);
    if (ready) release(ready);
    ready = update;
    onReady(update.version);
  } catch (err) {
    // 오프라인 등. 사용자를 방해하지 않고 다음 확인에서 다시 시도
    console.warn("업데이트 확인 실패:", err);
    if (update) release(update);
  } finally {
    checking = false;
  }
}

/** 시작 직후 1번, 그 다음 주기적으로 확인. 새 버전을 다 받으면 onReady(버전), 받아둔 것이 취소되면 onReady(null) */
export function startUpdateCheck(onReady: (version: string | null) => void) {
  // 개발 실행에서는 확인하지 않음
  if (import.meta.env.DEV) return;
  window.setTimeout(() => checkOnce(onReady), CHECK_DELAY);
  window.setInterval(() => checkOnce(onReady), CHECK_INTERVAL);
}

/** 설치는 한 번에 하나만. 버튼 설치와 창 닫기 설치가 겹치면 먼저 시작한 것을 같이 기다림 */
function install(restart: boolean): Promise<void> {
  if (!ready) return Promise.resolve();
  const update = ready;
  installing ??= update.install({ restartAfterInstall: restart }).finally(() => (installing = null));
  return installing;
}

/** 받아둔 업데이트가 있으면 설치. Windows 에서는 설치 프로그램이 앱을 끝냄 */
export async function installIfReady(): Promise<void> {
  try {
    // 사용자가 닫으려던 것이므로 설치 후 다시 켜지 않음
    await install(false);
  } catch (err) {
    console.warn("업데이트 설치 실패:", err);
  }
}

/** 받아둔 업데이트를 지금 설치하고 앱을 다시 켬. 호출 전에 노트를 저장해야 함 (앱이 바로 끝남) */
export const installNow = (): Promise<void> => install(true);

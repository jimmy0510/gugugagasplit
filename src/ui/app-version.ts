/**
 * 版本號比較，給 Android 的「有新版 APK」檢查用。純函式，可以直接用 Jest 測。
 *
 * 已安裝的版本取自原生層的 runtime version（app.json 的 `version`，
 * runtimeVersion 用的是 appVersion 策略）。它不會因為 OTA 更新而改變，
 * 所以真的代表「手機上這個 APK 是哪一版」。
 *
 * 歷史包袱：v1.6.0 以前的 APK 都沒有改過 app.json 的 version，一律是 1.0.0。
 * 而會跑到這段程式碼的安裝檔一定有 expo-updates，也就是 v1.6.0 起的。
 * 所以 1.0.0 視為 1.6.0。之後發 APK 時把 app.json 的 version 設成跟
 * Release 標籤一樣（標籤 v1.7.0 → version "1.7.0"），這裡就不用再加對照。
 */

const LEGACY_RUNTIME: Record<string, string> = {
  '1.0.0': '1.6.0',
};

/** "v1.6.0" / "1.6" / "1.6.0-beta" → [1, 6, 0]；看不懂就回 null */
export function parseVersion(text: string | null | undefined): number[] | null {
  if (!text) return null;
  const match = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?/.exec(text.trim());
  if (!match) return null;
  return [Number(match[1]), Number(match[2] ?? 0), Number(match[3] ?? 0)];
}

/** 原生 runtime version 對應到的 Release 版本 */
export function installedReleaseFor(runtimeVersion: string | null | undefined): string | null {
  if (!runtimeVersion) return null;
  return LEGACY_RUNTIME[runtimeVersion] ?? runtimeVersion;
}

/** latest 比 installed 新才回 true；任一邊看不懂就當作不用更新，寧可不吵 */
export function isNewerVersion(latest: string | null | undefined, installed: string | null | undefined): boolean {
  const a = parseVersion(latest);
  const b = parseVersion(installed);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i += 1) {
    if (a[i] !== b[i]) return a[i] > b[i];
  }
  return false;
}

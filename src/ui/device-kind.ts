/**
 * 從瀏覽器的 user agent 判斷對方用的是哪種手機。純函式，不 import React Native，Jest 可以直接測。
 *
 * iPadOS 13 之後的 Safari 預設送出桌機版 UA（看起來像 Mac），只能靠「Mac 卻有觸控」認出來。
 */
export type DeviceKind = 'android' | 'ios' | 'other';

export function deviceKindOf(userAgent: string, maxTouchPoints = 0): DeviceKind {
  if (/android/i.test(userAgent)) return 'android';
  if (/iphone|ipad|ipod/i.test(userAgent)) return 'ios';
  if (/macintosh/i.test(userAgent) && maxTouchPoints > 1) return 'ios';
  return 'other';
}

/** 位元組換成給人看的 MB，四捨五入到整數 */
export function megabytes(bytes: number): string {
  return `${Math.round(bytes / (1024 * 1024))} MB`;
}

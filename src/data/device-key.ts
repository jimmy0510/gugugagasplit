import type { Signer } from '../ledger';

/**
 * 網頁版沒有裝置金鑰：瀏覽器沒有安全又不會被清掉的地方放私鑰，
 * 所以網頁版寫的修訂一律不簽名，畫面標「網頁版，未簽名」。
 * 原生端的實作在 device-key.native.ts。
 */
export function loadDeviceKey(): Signer | null {
  return null;
}

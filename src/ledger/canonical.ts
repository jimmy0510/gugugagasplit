/**
 * 正規化 JSON：簽名與雜湊的對象。
 *
 * 同一份資料在不同裝置、不同時間序列化，必須得到「一模一樣的位元組」，
 * 簽名才驗得過。所以：物件的鍵一律排序、不留空白、數字只收整數
 * （金額本來就是整數的最小單位；小數像 paid_rate 一律先轉成字串）。
 * 遇到不支援的型別直接丟錯，而不是默默產生一個之後驗不過的簽名。
 */

export type Canonical =
  | null
  | boolean
  | number
  | string
  | Canonical[]
  | { [key: string]: Canonical };

export function canonicalJson(value: unknown): string {
  if (value === null) return 'null';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) {
      throw new Error(`簽名資料只能放整數，收到 ${value}`);
    }
    return String(value);
  }
  if (typeof value === 'string') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
  }
  throw new Error(`簽名資料不支援 ${typeof value}`);
}

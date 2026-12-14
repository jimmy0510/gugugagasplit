import { canonicalJson, type Canonical } from './canonical';
import { HEX128, HEX64, sha256Hex, signHex, verifyHex } from './crypto';

/**
 * 一筆「修訂」：某個實體（支出、還款、成員、群組、基準快照）的一次變更。
 *
 * 修訂只增不改（append-only）。內容是正規化 JSON（payload），
 * id = sha256(payload)，sig = 裝置私鑰對 payload 的 Ed25519 簽名。
 * 伺服器只負責保管與轉送，改不了內容——改了 id 就對不上，
 * 偽造則需要成員手機裡的私鑰。
 *
 * 網頁版沒有安全的地方放私鑰，所以寫出來的修訂 sig 為 null、
 * source 為 'web'，畫面上會標成「網頁版，未簽名」。
 */

export const REVISION_VERSION = 1;

export type EntityType = 'group' | 'member' | 'expense' | 'transfer' | 'baseline';
export const ENTITY_TYPES: readonly EntityType[] = [
  'group',
  'member',
  'expense',
  'transfer',
  'baseline',
];

export type RevisionSource = 'app' | 'web';

export interface RevisionPayload {
  v: typeof REVISION_VERSION;
  group_id: string;
  entity_type: EntityType;
  /** 實體 id；baseline 用裝置公鑰當 id（每台裝置在每個群組一條基準鏈） */
  entity_id: string;
  author_member_id: string;
  device_key: string | null;
  /** 這台裝置在這個群組的第幾筆修訂，從 1 開始，用來發現「中間少了一筆」 */
  device_seq: number | null;
  prev_device_rev: string | null;
  /** 寫入當下這個實體的所有最新修訂（通常 0 或 1 筆，同時編輯時可能多筆） */
  prevs: string[];
  client_time: string;
  source: RevisionSource;
  body: Canonical;
}

/** 伺服器 ledger_revisions 與本地 revisions 表共用的形狀 */
export interface RevisionRow {
  id: string;
  groupId: string;
  entityType: string;
  entityId: string;
  deviceKey: string | null;
  payload: string;
  sig: string | null;
  source: string;
}

export interface Revision {
  id: string;
  sig: string | null;
  p: RevisionPayload;
}

export interface Signer {
  secretHex: string;
  publicHex: string;
}

export type BuildInput = Omit<RevisionPayload, 'v' | 'source' | 'device_key' | 'prevs'> & {
  prevs: string[];
};

export function buildRevision(input: BuildInput, signer: Signer | null): RevisionRow {
  const payload: RevisionPayload = {
    ...input,
    v: REVISION_VERSION,
    prevs: [...new Set(input.prevs)].sort(),
    device_key: signer ? signer.publicHex : null,
    device_seq: signer ? input.device_seq : null,
    prev_device_rev: signer ? input.prev_device_rev : null,
    source: signer ? 'app' : 'web',
  };
  const text = canonicalJson(payload);
  return {
    id: sha256Hex(text),
    groupId: payload.group_id,
    entityType: payload.entity_type,
    entityId: payload.entity_id,
    deviceKey: payload.device_key,
    payload: text,
    sig: signer ? signHex(signer.secretHex, text) : null,
    source: payload.source,
  };
}

export type VerifyResult = { ok: true; rev: Revision } | { ok: false; reason: string };

/**
 * 檢查一筆修訂「本身」是否完好：雜湊、格式、欄位一致、簽名。
 * 不管這把金鑰是誰的——那是信任分析（analyze.ts）的事。
 */
export function verifyRevision(
  row: RevisionRow,
  options: { cryptoChecked?: boolean } = {},
): VerifyResult {
  // cryptoChecked：這筆在寫進本地時已經驗過雜湊和簽名（本地表的 verified = 1），
  // 只重做便宜的格式檢查。手機上每開一次畫面就重驗幾百個簽名太慢。
  const full = !options.cryptoChecked;
  if (full && sha256Hex(row.payload) !== row.id) return { ok: false, reason: 'id 和內容雜湊不符' };

  let p: RevisionPayload;
  try {
    p = JSON.parse(row.payload) as RevisionPayload;
  } catch {
    return { ok: false, reason: '內容不是 JSON' };
  }
  try {
    if (canonicalJson(p) !== row.payload) return { ok: false, reason: '內容不是正規格式' };
  } catch {
    return { ok: false, reason: '內容不是正規格式' };
  }

  if (p.v !== REVISION_VERSION) return { ok: false, reason: `不認得的版本 ${String(p.v)}` };
  if (!ENTITY_TYPES.includes(p.entity_type)) return { ok: false, reason: '不認得的實體類型' };
  if (
    p.group_id !== row.groupId ||
    p.entity_type !== row.entityType ||
    p.entity_id !== row.entityId ||
    p.device_key !== row.deviceKey ||
    p.source !== row.source
  ) {
    return { ok: false, reason: '欄位和簽名內容不一致' };
  }
  if (!Array.isArray(p.prevs) || typeof p.author_member_id !== 'string') {
    return { ok: false, reason: '缺少必要欄位' };
  }

  if (p.source === 'web') {
    if (row.sig !== null || p.device_key !== null || p.device_seq !== null) {
      return { ok: false, reason: '網頁版修訂不該帶金鑰' };
    }
    return { ok: true, rev: { id: row.id, sig: null, p } };
  }

  if (p.source !== 'app') return { ok: false, reason: '不認得的來源' };
  if (!p.device_key || !HEX64.test(p.device_key)) return { ok: false, reason: '公鑰格式錯誤' };
  if (!row.sig || !HEX128.test(row.sig)) return { ok: false, reason: '缺少簽名' };
  if (!Number.isSafeInteger(p.device_seq) || (p.device_seq as number) < 1) {
    return { ok: false, reason: '裝置序號錯誤' };
  }
  if (full && !verifyHex(row.sig, row.payload, p.device_key)) return { ok: false, reason: '簽名驗證失敗' };

  return { ok: true, rev: { id: row.id, sig: row.sig, p } };
}

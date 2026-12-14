import {
  analyzeGroup,
  baselineBody,
  canonicalJson,
  DELETED_BODY,
  entityHeads,
  expenseBody,
  nextRevision,
  sha256Hex,
  transferBody,
  verifyRevision,
  type Canonical,
  type EntityType,
  type GroupIntegrity,
  type RevisionRow,
  type Signer,
} from '../ledger';
import { bump } from './changes';
import { sqlite } from './db';
import { loadDeviceKey } from './device-key';
import { getUserId, supabase } from './supabase';
import type { GroupSnapshot } from './types';

/**
 * 原生端的簽名修改紀錄。
 *
 * 和既有同步刻意分開，原則是「簽名出問題，記帳照常」：
 *   - 修訂有自己的送出流程（本地表的 pushed 欄位），不進 outbox。
 *     伺服器拒收一筆修訂，不會把整條送出佇列堵住。
 *   - 拉取、送出、基準快照都包在 try 裡，失敗只記 log，不讓同步這一輪失敗。
 *   - 寫入時找不到金鑰或自己的成員列，就只寫帳不寫修訂；畫面會標成「未簽名」。
 */

let signer: Signer | null = null;

export function initLedger(): void {
  signer = loadDeviceKey();
}

export function devicePublicKey(): string | null {
  return signer?.publicHex ?? null;
}

const nowIso = () => new Date().toISOString();

function currentUserId(): string | null {
  try {
    return getUserId();
  } catch {
    return null;
  }
}

function myMemberId(groupId: string): string | null {
  const userId = currentUserId();
  if (!userId) return null;
  const row = sqlite.getFirstSync<{ id: string }>(
    'select id from group_members where group_id = ? and user_id = ? and deleted_at is null',
    [groupId, userId],
  );
  return row?.id ?? null;
}

type LocalRow = RevisionRow & { verified: number };

const SELECT_ROWS = `select id, group_id as groupId, entity_type as entityType, entity_id as entityId,
  device_key as deviceKey, payload, sig, source, verified from ledger_revisions`;

function insertRow(row: RevisionRow, pushed: number, verified: number): void {
  sqlite.runSync(
    `insert into ledger_revisions (id, group_id, entity_type, entity_id, device_key, payload, sig, source, pushed, verified)
     values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     on conflict (id) do update set pushed = max(ledger_revisions.pushed, excluded.pushed)`,
    [
      row.id,
      row.groupId,
      row.entityType,
      row.entityId,
      row.deviceKey,
      row.payload,
      row.sig,
      row.source,
      pushed,
      verified,
    ],
  );
}

// ---------------------------------------------------------------- 寫

/** 用這台手機的金鑰簽一筆修訂並存進本地。必須在呼叫端的 SQLite 交易裡 */
function write(
  groupId: string,
  memberId: string,
  entityType: EntityType,
  entityId: string,
  body: Canonical,
): RevisionRow | null {
  if (!signer) return null;
  const existing = sqlite.getAllSync<RevisionRow>(
    `${SELECT_ROWS} where group_id = ? and entity_type = ? and entity_id = ?`,
    [groupId, entityType, entityId],
  );
  const chain = sqlite.getFirstSync<{ seq: number; revId: string }>(
    'select seq, rev_id as revId from ledger_chain where group_id = ? and device_key = ?',
    [groupId, signer.publicHex],
  );
  const row = nextRevision({
    groupId,
    entityType,
    entityId,
    authorMemberId: memberId,
    body,
    prevs: entityHeads(existing, entityType, entityId),
    signer,
    chain,
  });
  insertRow(row, 0, 1);
  sqlite.runSync(
    `insert into ledger_chain (group_id, device_key, seq, rev_id) values (?, ?, ?, ?)
     on conflict (group_id, device_key) do update set seq = excluded.seq, rev_id = excluded.rev_id`,
    [groupId, signer.publicHex, (chain?.seq ?? 0) + 1, row.id],
  );
  return row;
}

/** 這把金鑰在這個群組綁過了沒；沒有就先綁（「這把金鑰是我的」） */
function ensureBound(groupId: string, memberId: string): void {
  if (!signer) return;
  const bound = sqlite.getFirstSync(
    `select 1 from ledger_revisions where group_id = ? and entity_type = 'member' and entity_id = ?
       and device_key = ? and json_extract(payload, '$.body.action') = 'bind_key'`,
    [groupId, memberId, signer.publicHex],
  );
  if (!bound) write(groupId, memberId, 'member', memberId, { action: 'bind_key', key: signer.publicHex });
}

/**
 * 記一筆帳的新版本。在寫快取「之前」呼叫（同一個交易裡），
 * 這樣別人的手機不會先拉到快取、後拉到修訂，短暫看到「不符」。
 */
export function recordRevision(
  groupId: string,
  entityType: EntityType,
  entityId: string,
  body: unknown,
): void {
  try {
    const memberId = myMemberId(groupId);
    if (!signer || !memberId) return;
    ensureBound(groupId, memberId);
    write(groupId, memberId, entityType, entityId, body as Canonical);
  } catch (err) {
    // 簽名失敗不該讓記帳失敗
    console.warn('寫入簽名修訂失敗', err);
  }
}

export function recordDeletion(groupId: string, entityType: 'expense' | 'transfer', entityId: string): void {
  recordRevision(groupId, entityType, entityId, DELETED_BODY);
}

export { expenseBody, transferBody };

/** 「我核對過安全碼了」：把目前看到、還沒確認的金鑰全部背書 */
export function endorseKeys(groupId: string, bindings: { memberId: string; key: string }[]): number {
  const memberId = myMemberId(groupId);
  if (!signer || !memberId) return 0;
  let written = 0;
  sqlite.withTransactionSync(() => {
    ensureBound(groupId, memberId);
    for (const binding of bindings) {
      if (binding.key === signer!.publicHex) continue;
      write(groupId, memberId, 'member', binding.memberId, { action: 'endorse', key: binding.key });
      written += 1;
    }
  });
  bump();
  return written;
}

// ---------------------------------------------------------------- 升級時的基準

/**
 * 每個群組：綁定這台手機的金鑰，並在第一次時簽一份基準快照
 * （當下每筆帳的雜湊）。舊帳沒人簽過名，這份快照讓「升級之後才被改」看得出來。
 */
export function bootstrapGroups(loadGroup: (groupId: string) => GroupSnapshot | null): void {
  if (!signer) return;
  const groups = sqlite.getAllSync<{ id: string }>('select id from groups where deleted_at is null');
  for (const { id } of groups) {
    try {
      const memberId = myMemberId(id);
      if (!memberId) continue;
      const hasBaseline = sqlite.getFirstSync(
        `select 1 from ledger_revisions where group_id = ? and entity_type = 'baseline' and device_key = ?`,
        [id, signer.publicHex],
      );
      const backfilled = sqlite.getFirstSync('select 1 from ledger_backfill where group_id = ?', [id]);
      sqlite.withTransactionSync(() => {
        ensureBound(id, memberId);
        // 等舊修訂補拉完再拍基準，免得把「已經有簽名」的帳也當成舊帳
        if (!hasBaseline && backfilled) {
          const snapshot = loadGroup(id);
          if (snapshot) write(id, memberId, 'baseline', signer!.publicHex, baselineBody(snapshot));
        }
      });
    } catch (err) {
      console.warn('建立簽名基準失敗', id, err);
    }
  }
}

// ---------------------------------------------------------------- 第 0 階段：看過的版本

/**
 * 把這支手機目前看到的每筆帳，和上次記下的版本比；變了就追加一筆。
 * 同步引擎在「拉取之前」和「拉取之後」各叫一次：之前那次留住被覆蓋前的舊值，
 * 之後那次記下新值。只增不改，伺服器之後怎麼改，手機都留著看過的樣子。
 */
export function observeLocal(loadGroup: (groupId: string) => GroupSnapshot | null): void {
  try {
    const groups = sqlite.getAllSync<{ id: string }>('select id from groups');
    const seenAt = nowIso();
    for (const { id: groupId } of groups) {
      const snapshot = loadGroup(groupId);
      const current = new Map<string, { type: 'expense' | 'transfer'; body: unknown }>();
      if (snapshot) {
        for (const e of snapshot.expenses) {
          const receiptIds = snapshot.receipts.filter((r) => r.expenseId === e.id).map((r) => r.id);
          current.set(e.id, { type: 'expense', body: expenseBody(e, receiptIds) });
        }
        for (const t of snapshot.transfers) current.set(t.id, { type: 'transfer', body: transferBody(t) });
      }
      const last = sqlite.getAllSync<{ entityId: string; entityType: string; hash: string }>(
        `select entity_id as entityId, entity_type as entityType, hash from local_history
         where id in (select max(id) from local_history where group_id = ? group by entity_id)`,
        [groupId],
      );
      const lastHash = new Map(last.map((r) => [r.entityId, r]));

      const append: [string, string, string, string][] = [];
      for (const [entityId, { type, body }] of current) {
        let text: string;
        try {
          text = canonicalJson(body);
        } catch {
          text = JSON.stringify(body);
        }
        const hash = sha256Hex(text);
        if (lastHash.get(entityId)?.hash !== hash) append.push([type, entityId, hash, text]);
      }
      const deletedHash = sha256Hex(canonicalJson(DELETED_BODY));
      for (const prev of last) {
        if (!current.has(prev.entityId) && prev.hash !== deletedHash) {
          append.push([prev.entityType, prev.entityId, deletedHash, canonicalJson(DELETED_BODY)]);
        }
      }
      if (append.length === 0) continue;
      sqlite.withTransactionSync(() => {
        for (const [type, entityId, hash, text] of append) {
          sqlite.runSync(
            `insert into local_history (group_id, entity_type, entity_id, hash, body, seen_at)
             values (?, ?, ?, ?, ?, ?)`,
            [groupId, type, entityId, hash, text, seenAt],
          );
        }
      });
    }
  } catch (err) {
    console.warn('記錄本地版本失敗', err);
  }
}

export interface SeenVersion {
  seenAt: string;
  body: unknown;
}

export function localHistoryOf(entityId: string): SeenVersion[] {
  return sqlite
    .getAllSync<{ seenAt: string; body: string }>(
      'select seen_at as seenAt, body from local_history where entity_id = ? order by id',
      [entityId],
    )
    .map((r) => ({ seenAt: r.seenAt, body: JSON.parse(r.body) as unknown }));
}

// ---------------------------------------------------------------- 同步

const PAGE_SIZE = 500;
const OVERLAP_MS = 1000;

interface ServerRow {
  id: string;
  group_id: string;
  entity_type: string;
  entity_id: string;
  device_key: string | null;
  payload: string;
  sig: string | null;
  source: string;
  received_at: string;
}

const fromServer = (r: ServerRow): RevisionRow => ({
  id: r.id,
  groupId: r.group_id,
  entityType: r.entity_type,
  entityId: r.entity_id,
  deviceKey: r.device_key,
  payload: r.payload,
  sig: r.sig,
  source: r.source,
});

function storePulled(rows: ServerRow[]): void {
  sqlite.withTransactionSync(() => {
    for (const r of rows) {
      const exists = sqlite.getFirstSync('select 1 from ledger_revisions where id = ?', [r.id]);
      const row = fromServer(r);
      // 驗一次就記下結果；驗不過的也留著（verified = -1），問題要能被看見
      const verified = exists ? 1 : verifyRevision(row).ok ? 1 : -1;
      insertRow(row, 1, verified);
    }
  });
}

/** 依 received_at 游標拉新修訂；新加入的群組另外整包補拉 */
export async function pullRevisions(): Promise<number> {
  let total = 0;
  for (;;) {
    const cursorRow = sqlite.getFirstSync<{ cursor: string }>(
      "select cursor from sync_state where table_name = 'ledger_revisions'",
    );
    const cursor = cursorRow?.cursor ?? '1970-01-01T00:00:00Z';
    const since = new Date(new Date(cursor).getTime() - OVERLAP_MS).toISOString();
    const { data, error } = await supabase
      .from('ledger_revisions')
      .select('*')
      .gt('received_at', since)
      .order('received_at', { ascending: true })
      .limit(PAGE_SIZE);
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as ServerRow[];
    if (rows.length === 0) break;
    storePulled(rows);
    sqlite.runSync(
      `insert into sync_state (table_name, cursor) values ('ledger_revisions', ?)
       on conflict (table_name) do update set cursor = excluded.cursor`,
      [rows[rows.length - 1].received_at],
    );
    total += rows.length;
    if (rows.length < PAGE_SIZE) break;
  }

  const pending = sqlite.getAllSync<{ id: string }>(
    'select id from groups where deleted_at is null and id not in (select group_id from ledger_backfill)',
  );
  for (const { id } of pending) {
    let after = '1970-01-01T00:00:00Z';
    for (;;) {
      const { data, error } = await supabase
        .from('ledger_revisions')
        .select('*')
        .eq('group_id', id)
        .gte('received_at', after)
        .order('received_at', { ascending: true })
        .order('id', { ascending: true })
        .limit(PAGE_SIZE);
      if (error) throw new Error(error.message);
      const rows = (data ?? []) as ServerRow[];
      storePulled(rows);
      total += rows.length;
      if (rows.length < PAGE_SIZE) break;
      // 同一個時間點剛好跨頁時會重拉幾筆，insert 本來就會去重
      const next = rows[rows.length - 1].received_at;
      if (next === after) break;
      after = next;
    }
    sqlite.runSync('insert or ignore into ledger_backfill (group_id) values (?)', [id]);
  }

  if (total > 0) bump();
  return total;
}

/**
 * 把本地還沒送出的修訂送上伺服器，照寫入順序。
 * 失敗就停在那一筆（後面的序號要接著它），下一輪再試；
 * 伺服器明確拒收（格式或內容驗證不過）的標成 -1，不再擋住後面的。
 */
export async function pushRevisions(): Promise<number> {
  const rows = sqlite.getAllSync<RevisionRow>(
    `select id, group_id as groupId, entity_type as entityType, entity_id as entityId,
       device_key as deviceKey, payload, sig, source
     from ledger_revisions where pushed = 0
     order by (push_error is not null), rowid limit 200`,
  );
  let pushed = 0;
  for (const row of rows) {
    const { error } = await supabase.from('ledger_revisions').upsert(
      {
        id: row.id,
        group_id: row.groupId,
        entity_type: row.entityType,
        entity_id: row.entityId,
        device_key: row.deviceKey,
        payload: row.payload,
        sig: row.sig,
        source: row.source,
      },
      { onConflict: 'id', ignoreDuplicates: true },
    );
    if (error) {
      const code = error.code ?? '';
      // 42501 權限、23503 外鍵：通常是群組或成員還在帳的佇列裡沒傳上去，
      // 下一輪再試；先跳過它，免得卡住後面的修訂（失敗過的會排到最後）。
      const waiting = code === '42501' || code === '23503';
      // 其他 22xxx 資料格式、23xxx 約束、P0001 觸發器驗證：重送也不會過
      const rejected = !waiting && /^(22|23|P0)/.test(code);
      sqlite.runSync('update ledger_revisions set pushed = ?, push_error = ? where id = ?', [
        rejected ? -1 : 0,
        `${code} ${error.message}`.slice(0, 300),
        row.id,
      ]);
      if (!rejected && !waiting) break;
      continue;
    }
    sqlite.runSync('update ledger_revisions set pushed = 1, push_error = null where id = ?', [row.id]);
    pushed += 1;
  }
  return pushed;
}

// ---------------------------------------------------------------- 讀

/** 對照簽名紀錄與本地的帳。分析失敗就回傳 null，畫面照舊顯示伺服器的帳 */
export function integrityOf(snapshot: GroupSnapshot): GroupIntegrity | null {
  try {
    const rows = sqlite.getAllSync<LocalRow>(`${SELECT_ROWS} where group_id = ?`, [snapshot.group.id]);
    const cryptoChecked = new Set(rows.filter((r) => r.verified === 1).map((r) => r.id));
    return analyzeGroup({
      rows,
      viewerKeys: signer ? [signer.publicHex] : [],
      snapshot,
      cryptoChecked,
    });
  } catch (err) {
    console.warn('分析簽名紀錄失敗', err);
    return null;
  }
}

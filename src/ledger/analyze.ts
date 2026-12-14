import type { Expense, GroupSnapshot, Transfer } from '../data/types';
import {
  bodyHash,
  changedFields,
  expenseBody,
  expenseFromBody,
  isDeletedBody,
  transferBody,
  transferFromBody,
  type ExpenseBody,
  type TransferBody,
} from './bodies';
import { verifyRevision, type Revision, type RevisionRow } from './revision';

/**
 * 信任分析：把一個群組的所有修訂，和伺服器給的帳（本地快取）對照。
 *
 * 以「看的人」為中心：自己手機的金鑰一定可信；群組建立者在建立當下
 * 簽的那把金鑰也可信；被可信金鑰「核對過」（endorse）的金鑰跟著可信。
 * 其他已綁定到某位成員、但還沒人核對過的金鑰，算「金鑰未確認」——
 * 第一次見到就先相信（TOFU），但畫面要讓人看得出來。
 *
 * 伺服器的帳和簽名不符時怎麼呈現，取決於群組是否「全員升級」：
 * 每位有帳號的成員都至少綁了一把金鑰。還沒全員升級時，舊版 App
 * 本來就會寫出沒簽名的改動，所以只標灰色「未簽名的改動」、照伺服器顯示；
 * 全員升級後，不符就是紅色警告，畫面改顯示最後一個簽名版本。
 */

export type KeyStatus = 'confirmed' | 'unconfirmed';

export type EntityStatus =
  /** 最新版本有簽名，金鑰已核對 */
  | 'signed'
  /** 有簽名，但金鑰還沒人核對 */
  | 'unconfirmed'
  /** 網頁版寫的，沒有簽名 */
  | 'web'
  /** 升級前就存在、和簽名基準相符的舊帳 */
  | 'baseline'
  /** 伺服器上的版本沒有對應的簽名紀錄 */
  | 'unsigned'
  /** 伺服器上的版本和簽名紀錄不符（全員升級後才會出現） */
  | 'mismatch';

export type Tone = 'ok' | 'note' | 'warn' | 'bad';

export interface EntityIntegrity {
  status: EntityStatus;
  tone: Tone;
  /** 有兩台裝置同時改了這筆 */
  conflict: boolean;
  /** 修改紀錄中間有缺 */
  gap: boolean;
  /** 畫面顯示的是簽名版本，而不是伺服器上的版本 */
  shownFromSignature: boolean;
}

export interface HistoryEntry {
  id: string;
  time: string;
  authorMemberId: string;
  action: 'create' | 'edit' | 'delete';
  changed: string[];
  trust: 'signed' | 'unconfirmed' | 'web';
}

export interface MemberKeys {
  keys: { key: string; status: KeyStatus }[];
}

export interface Problems {
  /** 驗證失敗或金鑰不屬於署名成員的修訂 */
  invalid: number;
  /** 某台裝置的修訂序號中間少了 */
  missing: number;
  /** 同一把金鑰在同一序號簽了兩筆不同的修訂 */
  forked: number;
  /** 簽名基準裡有、伺服器上卻不見了的舊帳 */
  vanished: number;
  /** 同一把金鑰被綁到兩位不同成員 */
  keyClash: number;
}

export interface GroupIntegrity {
  fullyUpgraded: boolean;
  entities: Record<string, EntityIntegrity>;
  members: Record<string, MemberKeys>;
  problems: Problems;
  /** 已綁定的 (成員, 金鑰)，安全碼和「我核對過了」用 */
  bindings: { memberId: string; key: string }[];
  /** 依上面的判斷調整過、要給畫面與結餘計算用的帳 */
  display: GroupSnapshot;
  history: Record<string, HistoryEntry[]>;
}

type MemberBody =
  | { action: 'bind_key'; key: string }
  | { action: 'endorse'; key: string }
  | { action: 'add'; name: string };

type BaselineBody = {
  members: string[];
  expenses: Record<string, string>;
  transfers: Record<string, string>;
};

/** 伺服器的帳可能被塞進奇怪的值（例如小數金額），雜湊不出來就當作「不符」，而不是讓畫面當掉 */
function safeHash(body: unknown): string {
  try {
    return bodyHash(body);
  } catch {
    return 'unhashable';
  }
}

const byTime = (a: Revision, b: Revision) =>
  a.p.client_time < b.p.client_time
    ? -1
    : a.p.client_time > b.p.client_time
      ? 1
      : a.id < b.id
        ? -1
        : a.id > b.id
          ? 1
          : 0;

export function analyzeGroup(input: {
  rows: RevisionRow[];
  viewerKeys: string[];
  snapshot: GroupSnapshot;
  /** 已經驗過雜湊與簽名的修訂 id（本地快取），這些只做格式檢查 */
  cryptoChecked?: Set<string>;
}): GroupIntegrity {
  const { snapshot } = input;
  const groupId = snapshot.group.id;
  const problems: Problems = { invalid: 0, missing: 0, forked: 0, vanished: 0, keyClash: 0 };

  // 1. 每筆修訂自己的完整性
  const valid: Revision[] = [];
  const seen = new Set<string>();
  for (const row of input.rows) {
    if (seen.has(row.id)) continue;
    seen.add(row.id);
    if (row.groupId !== groupId) continue;
    const result = verifyRevision(row, { cryptoChecked: input.cryptoChecked?.has(row.id) });
    if (result.ok) valid.push(result.rev);
    else problems.invalid += 1;
  }
  valid.sort(byTime);

  // 2. 金鑰綁定：成員用自己的金鑰簽「這把金鑰是我的」
  const keyOwner = new Map<string, string>();
  for (const rev of valid) {
    if (rev.p.entity_type !== 'member' || rev.p.source !== 'app') continue;
    const body = rev.p.body as MemberBody;
    if (body?.action !== 'bind_key') continue;
    if (body.key !== rev.p.device_key || rev.p.author_member_id !== rev.p.entity_id) continue;
    const owner = keyOwner.get(body.key);
    if (owner === undefined) keyOwner.set(body.key, rev.p.entity_id);
    else if (owner !== rev.p.entity_id) problems.keyClash += 1;
  }

  const boundBy = (rev: Revision): boolean =>
    rev.p.source === 'app' &&
    rev.p.device_key !== null &&
    keyOwner.get(rev.p.device_key) === rev.p.author_member_id;

  // 3. 可信金鑰：自己的、建立群組時的、以及被可信金鑰核對過的
  const confirmed = new Set<string>(input.viewerKeys);
  const genesis = valid.find(
    (rev) =>
      rev.p.entity_type === 'group' &&
      boundBy(rev) &&
      (rev.p.body as { action?: string })?.action === 'create',
  );
  if (genesis?.p.device_key) confirmed.add(genesis.p.device_key);

  const endorsements = valid.filter(
    (rev) =>
      rev.p.entity_type === 'member' &&
      boundBy(rev) &&
      (rev.p.body as MemberBody)?.action === 'endorse',
  );
  for (let changed = true; changed; ) {
    changed = false;
    for (const rev of endorsements) {
      const key = (rev.p.body as { key: string }).key;
      if (confirmed.has(key) || !confirmed.has(rev.p.device_key as string)) continue;
      if (keyOwner.get(key) !== rev.p.entity_id) continue;
      confirmed.add(key);
      changed = true;
    }
  }

  const trustOf = (rev: Revision): 'signed' | 'unconfirmed' | 'web' | null => {
    if (rev.p.source === 'web') return 'web';
    if (!boundBy(rev)) return null;
    return confirmed.has(rev.p.device_key as string) ? 'signed' : 'unconfirmed';
  };

  // 綁定的修訂本身也算數；其餘金鑰不屬於署名成員的，一律當作無效
  const trusted: Revision[] = [];
  for (const rev of valid) {
    if (trustOf(rev) === null) problems.invalid += 1;
    else trusted.push(rev);
  }

  // 4. 每台裝置的修訂鏈：序號要從 1 連續，前一筆要對得上
  const byDevice = new Map<string, Revision[]>();
  for (const rev of trusted) {
    if (rev.p.source !== 'app') continue;
    const list = byDevice.get(rev.p.device_key as string) ?? [];
    list.push(rev);
    byDevice.set(rev.p.device_key as string, list);
  }
  for (const list of byDevice.values()) {
    const bySeq = new Map<number, Revision[]>();
    for (const rev of list) {
      const seq = rev.p.device_seq as number;
      bySeq.set(seq, [...(bySeq.get(seq) ?? []), rev]);
    }
    const max = Math.max(...bySeq.keys());
    for (let seq = 1; seq <= max; seq += 1) {
      const here = bySeq.get(seq);
      if (!here) {
        problems.missing += 1;
        continue;
      }
      if (here.length > 1) problems.forked += 1;
      const before = bySeq.get(seq - 1);
      for (const rev of here) {
        if (seq === 1 ? rev.p.prev_device_rev !== null : before && !before.some((b) => b.id === rev.p.prev_device_rev)) {
          problems.missing += 1;
        }
      }
    }
  }

  // 5. 誰升級了
  const members: Record<string, MemberKeys> = {};
  const bindings: { memberId: string; key: string }[] = [];
  for (const [key, memberId] of keyOwner) {
    members[memberId] ??= { keys: [] };
    members[memberId].keys.push({ key, status: confirmed.has(key) ? 'confirmed' : 'unconfirmed' });
    bindings.push({ memberId, key });
  }
  const fullyUpgraded = snapshot.members
    .filter((m) => m.userId !== null)
    .every((m) => (members[m.id]?.keys.length ?? 0) > 0);

  // 6. 基準快照：升級那一刻，每台裝置把當時看到的帳簽一份
  const anchored = { expense: new Map<string, Set<string>>(), transfer: new Map<string, Set<string>>() };
  for (const rev of trusted) {
    if (rev.p.entity_type !== 'baseline' || rev.p.source !== 'app') continue;
    const body = rev.p.body as BaselineBody;
    for (const [type, map] of [
      ['expense', body?.expenses],
      ['transfer', body?.transfers],
    ] as const) {
      for (const [id, hash] of Object.entries(map ?? {})) {
        const set = anchored[type].get(id) ?? new Set<string>();
        set.add(hash);
        anchored[type].set(id, set);
      }
    }
  }

  // 7. 逐筆對照
  const entities: Record<string, EntityIntegrity> = {};
  const history: Record<string, HistoryEntry[]> = {};
  const revsOf = new Map<string, Revision[]>();
  for (const rev of trusted) {
    if (rev.p.entity_type !== 'expense' && rev.p.entity_type !== 'transfer') continue;
    const key = `${rev.p.entity_type}:${rev.p.entity_id}`;
    revsOf.set(key, [...(revsOf.get(key) ?? []), rev]);
  }

  const receiptIdsOf = (expenseId: string) =>
    snapshot.receipts.filter((r) => r.expenseId === expenseId).map((r) => r.id);

  const shownExpenses = new Map<string, Expense>(snapshot.expenses.map((e) => [e.id, e]));
  const shownTransfers = new Map<string, Transfer>(snapshot.transfers.map((t) => [t.id, t]));

  const cacheBody = {
    expense: (id: string) => {
      const e = snapshot.expenses.find((x) => x.id === id);
      return e ? expenseBody(e, receiptIdsOf(id)) : null;
    },
    transfer: (id: string) => {
      const t = snapshot.transfers.find((x) => x.id === id);
      return t ? transferBody(t) : null;
    },
  };

  const mismatchTone: Tone = fullyUpgraded ? 'bad' : 'warn';

  const judge = (type: 'expense' | 'transfer', id: string, createdBy: string | null) => {
    const revs = (revsOf.get(`${type}:${id}`) ?? []).sort(byTime);
    const cache = cacheBody[type](id);
    const cacheHash = cache ? safeHash(cache) : null;

    if (revs.length === 0) {
      if (!cache) return;
      const anchors = anchored[type].get(id);
      const ok = anchors?.has(cacheHash as string) ?? false;
      entities[id] = {
        status: ok ? 'baseline' : 'unsigned',
        tone: ok ? 'ok' : mismatchTone,
        conflict: false,
        gap: false,
        shownFromSignature: false,
      };
      return;
    }

    // 修改紀錄
    const ids = new Set(revs.map((r) => r.id));
    const referenced = new Set(revs.flatMap((r) => r.p.prevs));
    const gap = [...referenced].some((prev) => !ids.has(prev));
    const heads = revs.filter((r) => !referenced.has(r.id));
    const head = heads[heads.length - 1] ?? revs[revs.length - 1];

    const bodyById = new Map(revs.map((r) => [r.id, r.p.body]));
    history[id] = revs.map((rev, index) => {
      const prev = rev.p.prevs.map((p) => bodyById.get(p)).find(Boolean) ?? (index > 0 ? revs[index - 1].p.body : null);
      return {
        id: rev.id,
        time: rev.p.client_time,
        authorMemberId: rev.p.author_member_id,
        action: isDeletedBody(rev.p.body) ? 'delete' : prev && !isDeletedBody(prev) ? 'edit' : 'create',
        changed: changedFields(type, prev, rev.p.body),
        trust: trustOf(rev) as 'signed' | 'unconfirmed' | 'web',
      };
    });

    const matching = heads.find((h) =>
      isDeletedBody(h.p.body) ? cache === null : cacheHash !== null && safeHash(h.p.body) === cacheHash,
    );

    if (matching) {
      if (!cache) return; // 已刪除，伺服器也是刪除
      const trust = trustOf(matching) as 'signed' | 'unconfirmed' | 'web';
      entities[id] = {
        status: trust,
        tone: trust === 'signed' ? 'ok' : 'note',
        conflict: heads.length > 1,
        gap,
        shownFromSignature: false,
      };
      if (gap) entities[id].tone = mismatchTone;
      return;
    }

    // 不符
    const headTrust = trustOf(head);
    const restore = fullyUpgraded && headTrust !== 'web';
    if (restore) {
      if (isDeletedBody(head.p.body)) {
        if (type === 'expense') shownExpenses.delete(id);
        else shownTransfers.delete(id);
      } else if (type === 'expense') {
        shownExpenses.set(
          id,
          expenseFromBody(id, groupId, createdBy ?? '', head.p.body as unknown as ExpenseBody),
        );
      } else {
        shownTransfers.set(id, transferFromBody(id, groupId, head.p.body as unknown as TransferBody));
      }
    }
    if (!cache && !restore) {
      // 伺服器上沒有、也不還原：還沒全員升級時，可能是舊版 App 刪的
      if (!isDeletedBody(head.p.body)) problems.vanished += 1;
      return;
    }
    entities[id] = {
      status: restore ? 'mismatch' : 'unsigned',
      tone: mismatchTone,
      conflict: heads.length > 1,
      gap,
      shownFromSignature: restore,
    };
  };

  const expenseIds = new Set<string>([
    ...snapshot.expenses.map((e) => e.id),
    ...[...revsOf.keys()].filter((k) => k.startsWith('expense:')).map((k) => k.slice(8)),
  ]);
  const transferIds = new Set<string>([
    ...snapshot.transfers.map((t) => t.id),
    ...[...revsOf.keys()].filter((k) => k.startsWith('transfer:')).map((k) => k.slice(9)),
  ]);
  for (const id of expenseIds) {
    judge('expense', id, snapshot.expenses.find((e) => e.id === id)?.createdBy ?? null);
  }
  for (const id of transferIds) judge('transfer', id, null);

  // 基準裡有、但伺服器上沒有、也沒有任何修訂交代去向的舊帳
  for (const type of ['expense', 'transfer'] as const) {
    for (const id of anchored[type].keys()) {
      if (revsOf.has(`${type}:${id}`)) continue;
      if (cacheBody[type](id) === null) problems.vanished += 1;
    }
  }

  return {
    fullyUpgraded,
    entities,
    members,
    problems,
    bindings,
    history,
    display: {
      ...snapshot,
      expenses: [...shownExpenses.values()],
      transfers: [...shownTransfers.values()],
    },
  };
}

/** 有沒有需要讓人注意的問題，以及最嚴重的程度 */
export function overallTone(integrity: GroupIntegrity): Tone {
  const p = integrity.problems;
  const entityTones = Object.values(integrity.entities).map((e) => e.tone);
  if (p.invalid > 0 || p.forked > 0 || p.keyClash > 0 || entityTones.includes('bad')) return 'bad';
  if ((p.missing > 0 || p.vanished > 0) && integrity.fullyUpgraded) return 'bad';
  if (p.missing > 0 || p.vanished > 0 || entityTones.includes('warn')) return 'warn';
  return 'ok';
}

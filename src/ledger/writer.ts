import type { GroupSnapshot } from '../data/types';
import { bodyHash, expenseBody, transferBody } from './bodies';
import type { Canonical } from './canonical';
import { buildRevision, type EntityType, type RevisionRow, type Signer } from './revision';

/**
 * 寫修訂時需要的小工具。手機和網頁共用，所以同樣不碰任何平台 API。
 */

/** 某個實體目前的最新修訂（沒有被其他修訂當成「前一版」的那些） */
export function entityHeads(
  rows: Pick<RevisionRow, 'id' | 'entityType' | 'entityId' | 'payload'>[],
  entityType: EntityType,
  entityId: string,
): string[] {
  const mine = rows.filter((r) => r.entityType === entityType && r.entityId === entityId);
  const referenced = new Set<string>();
  for (const row of mine) {
    try {
      for (const prev of (JSON.parse(row.payload) as { prevs?: string[] }).prevs ?? []) {
        referenced.add(prev);
      }
    } catch {
      // 壞掉的修訂不參與
    }
  }
  return mine.map((r) => r.id).filter((id) => !referenced.has(id));
}

export interface ChainHead {
  seq: number;
  revId: string;
}

export function nextRevision(input: {
  groupId: string;
  entityType: EntityType;
  entityId: string;
  authorMemberId: string;
  body: Canonical;
  prevs: string[];
  signer: Signer | null;
  chain: ChainHead | null;
  clientTime?: string;
}): RevisionRow {
  return buildRevision(
    {
      group_id: input.groupId,
      entity_type: input.entityType,
      entity_id: input.entityId,
      author_member_id: input.authorMemberId,
      device_seq: input.signer ? (input.chain?.seq ?? 0) + 1 : null,
      prev_device_rev: input.signer ? (input.chain?.revId ?? null) : null,
      prevs: input.prevs,
      client_time: input.clientTime ?? new Date().toISOString(),
      body: input.body,
    },
    input.signer,
  );
}

/** 升級當下的基準快照：每筆帳的雜湊 */
export function baselineBody(snapshot: GroupSnapshot): Canonical {
  const receiptIdsOf = (expenseId: string) =>
    snapshot.receipts.filter((r) => r.expenseId === expenseId).map((r) => r.id);
  const expenses: Record<string, string> = {};
  for (const e of snapshot.expenses) expenses[e.id] = bodyHash(expenseBody(e, receiptIdsOf(e.id)));
  const transfers: Record<string, string> = {};
  for (const t of snapshot.transfers) transfers[t.id] = bodyHash(transferBody(t));
  return {
    members: snapshot.members.map((m) => m.id).sort(),
    expenses,
    transfers,
  };
}

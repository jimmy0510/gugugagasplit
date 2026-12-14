import type { SplitType } from '../domain';
import type { Expense, Transfer } from '../data/types';
import { canonicalJson, type Canonical } from './canonical';
import { sha256Hex } from './crypto';

/**
 * 支出與還款「被簽名的內容」長什麼樣。
 *
 * 同一筆帳，從本地 SQLite、從伺服器、從使用者剛填的表單算出來的內容
 * 必須完全相同，比對才有意義。所以這裡把所有會因來源而不同的寫法壓平：
 *   - 時間一律轉成 epoch 毫秒（伺服器回的 timestamptz 字串格式和手機寫的不同）
 *   - 小數（分攤比例、匯率）一律轉成正規的十進位字串
 *   - 空字串和 null 視為相同（選填欄位）
 *   - 出錢人、分攤依成員 id 排序；收據只記 id
 */

export type ExpenseBody = {
  title: string;
  category: string | null;
  currency: string;
  amount_minor: number;
  split_type: string;
  paid_at: number | string;
  payers: { member_id: string; amount_minor: number }[];
  splits: { member_id: string; amount_minor: number; share_value: string | null }[];
  receipts: string[];
};

export type TransferBody = {
  from_member_id: string;
  to_member_id: string;
  currency: string;
  amount_minor: number;
  paid_currency: string | null;
  paid_amount_minor: number | null;
  paid_rate: string | null;
  note: string | null;
  paid_at: number | string;
};

export const DELETED_BODY = { deleted: true } as const;

export function isDeletedBody(body: unknown): boolean {
  return Boolean(body && typeof body === 'object' && (body as { deleted?: unknown }).deleted === true);
}

export function timeKey(value: string): number | string {
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : value;
}

function timeFromKey(value: number | string): string {
  return typeof value === 'number' ? new Date(value).toISOString() : value;
}

export function decimalKey(value: number | string | null | undefined): string | null {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? String(n) : String(value);
}

const optional = (value: string | null | undefined): string | null => (value ? value : null);

const byMember = <T extends { member_id: string }>(a: T, b: T) =>
  a.member_id < b.member_id ? -1 : a.member_id > b.member_id ? 1 : 0;

export function expenseBody(expense: Expense, receiptIds: string[]): ExpenseBody {
  return {
    title: expense.title,
    category: optional(expense.category),
    currency: expense.currency,
    amount_minor: expense.amountMinor,
    split_type: expense.splitType,
    paid_at: timeKey(expense.paidAt),
    payers: expense.payers
      .map((p) => ({ member_id: p.memberId, amount_minor: p.amountMinor }))
      .sort(byMember),
    splits: expense.splits
      .map((s) => ({
        member_id: s.memberId,
        amount_minor: s.amountMinor,
        share_value: decimalKey(s.shareValue),
      }))
      .sort(byMember),
    receipts: [...new Set(receiptIds)].sort(),
  };
}

export function transferBody(transfer: Transfer): TransferBody {
  return {
    from_member_id: transfer.fromMemberId,
    to_member_id: transfer.toMemberId,
    currency: transfer.currency,
    amount_minor: transfer.amountMinor,
    paid_currency: optional(transfer.paidCurrency),
    paid_amount_minor: transfer.paidAmountMinor ?? null,
    paid_rate: decimalKey(transfer.paidRate),
    note: optional(transfer.note),
    paid_at: timeKey(transfer.paidAt),
  };
}

export function bodyHash(body: unknown): string {
  return sha256Hex(canonicalJson(body));
}

export function asCanonical(body: ExpenseBody | TransferBody | Record<string, unknown>): Canonical {
  return body as unknown as Canonical;
}

/** 從簽名內容還原畫面要的形狀（伺服器資料和簽名不符時，畫面改顯示簽名版本） */
export function expenseFromBody(
  id: string,
  groupId: string,
  createdBy: string,
  body: ExpenseBody,
): Expense {
  return {
    id,
    groupId,
    title: body.title,
    category: body.category,
    currency: body.currency,
    amountMinor: body.amount_minor,
    splitType: body.split_type as SplitType,
    paidAt: timeFromKey(body.paid_at),
    createdBy,
    payers: body.payers.map((p) => ({ memberId: p.member_id, amountMinor: p.amount_minor })),
    splits: body.splits.map((s) => ({
      memberId: s.member_id,
      amountMinor: s.amount_minor,
      shareValue: s.share_value === null ? null : Number(s.share_value),
    })),
  };
}

export function transferFromBody(id: string, groupId: string, body: TransferBody): Transfer {
  return {
    id,
    groupId,
    fromMemberId: body.from_member_id,
    toMemberId: body.to_member_id,
    currency: body.currency,
    amountMinor: body.amount_minor,
    paidCurrency: body.paid_currency,
    paidAmountMinor: body.paid_amount_minor,
    paidRate: body.paid_rate,
    note: body.note,
    paidAt: timeFromKey(body.paid_at),
  };
}

/** 兩個版本差在哪些欄位（修改紀錄用），回傳中文欄位名 */
export function changedFields(
  type: 'expense' | 'transfer',
  before: unknown,
  after: unknown,
): string[] {
  if (!before || !after || isDeletedBody(before) || isDeletedBody(after)) return [];
  const labels: Record<string, string> =
    type === 'expense'
      ? {
          title: '項目',
          category: '類別',
          currency: '幣別',
          amount_minor: '金額',
          split_type: '分法',
          paid_at: '時間',
          payers: '出錢的人',
          splits: '分攤',
          receipts: '收據',
        }
      : {
          from_member_id: '付款人',
          to_member_id: '收款人',
          currency: '幣別',
          amount_minor: '金額',
          paid_currency: '實付幣別',
          paid_amount_minor: '實付金額',
          paid_rate: '匯率',
          note: '備註',
          paid_at: '時間',
        };
  const a = before as Record<string, unknown>;
  const b = after as Record<string, unknown>;
  return Object.keys(labels).filter((k) => canonicalJson(a[k] ?? null) !== canonicalJson(b[k] ?? null)).map((k) => labels[k]);
}

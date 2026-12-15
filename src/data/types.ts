import type { SplitInput, SplitType } from '../domain';
import type { GroupIntegrity, HistoryEntry } from '../ledger/analyze';

/** UI 與資料層之間的共用形狀。Android 與 Web 兩條路徑都回傳這些型別。 */

export interface Group {
  id: string;
  name: string;
  defaultCurrency: string;
  createdBy: string;
  archivedAt: string | null;
  /** 群組背景色 '#RRGGBB'。跟 backgroundPath 二選一，都沒有就是預設樣式 */
  backgroundColor: string | null;
  /** 群組背景圖的 storage 路徑（group-backgrounds bucket） */
  backgroundPath: string | null;
}

/** 改群組本身的欄位時能帶的東西。只傳要改的那些；背景欄位傳 null 代表清掉 */
export interface GroupPatch {
  name?: string;
  defaultCurrency?: string;
  backgroundColor?: string | null;
  backgroundPath?: string | null;
}

export interface Member {
  id: string;
  groupId: string;
  userId: string | null;
  name: string;
  role: string;
  /** storage 路徑，尚未設定頭像則為 null。幽靈成員永遠是 null */
  avatarPath: string | null;
}

export interface ExpensePayer {
  memberId: string;
  amountMinor: number;
}

export interface ExpenseSplit {
  memberId: string;
  amountMinor: number;
  shareValue: number | null;
}

export interface Expense {
  id: string;
  groupId: string;
  title: string;
  category: string | null;
  currency: string;
  amountMinor: number;
  splitType: SplitType;
  paidAt: string;
  createdBy: string;
  payers: ExpensePayer[];
  splits: ExpenseSplit[];
}

export interface Transfer {
  id: string;
  groupId: string;
  fromMemberId: string;
  toMemberId: string;
  /** 被清掉的債的幣別與金額——餘額只看這兩個 */
  currency: string;
  amountMinor: number;
  /** 跨幣別清算的實付紀錄，純顯示 */
  paidCurrency: string | null;
  paidAmountMinor: number | null;
  paidRate: string | null;
  note: string | null;
  paidAt: string;
}

export interface Receipt {
  id: string;
  expenseId: string;
  groupId: string;
  storagePath: string;
  /** 還沒上傳完成前，本地檔案的路徑 */
  localPath: string | null;
}

/** 一個群組的完整資料。群組規模小，一次全載最單純。 */
export interface GroupSnapshot {
  group: Group;
  members: Member[];
  expenses: Expense[];
  transfers: Transfer[];
  receipts: Receipt[];
  /**
   * 和簽名修改紀錄對照的結果。沒有任何修訂可對照、或分析失敗時為 undefined，
   * 畫面就照舊顯示，不出現任何簽名相關的提示。
   */
  integrity?: GroupIntegrity;
}

/** 一筆帳的修改紀錄 */
export interface EntityHistory {
  /** 簽名修訂（所有成員共享） */
  signed: HistoryEntry[];
  /** 這支手機看過的每個版本（第 0 階段，只在手機上；網頁版沒有） */
  seen: { seenAt: string; body: unknown }[];
}

// ---------------------------------------------------------------- 寫入輸入

export interface SaveExpenseInput {
  /** 編輯既有支出時帶原 id，新增不帶 */
  id?: string;
  groupId: string;
  title: string;
  category?: string;
  currency: string;
  amountMinor: number;
  splitType: SplitType;
  paidAt: string;
  /** 誰出了多少（多人共同出錢時金額須自行分配好，總和等於 amountMinor） */
  payers: ExpensePayer[];
  /** 怎麼分，value 的意義依 splitType 而定（見 domain/split.ts） */
  splitInputs: SplitInput[];
  userId: string;
}

export interface SaveTransferInput {
  id?: string;
  groupId: string;
  fromMemberId: string;
  toMemberId: string;
  /** 被清掉的債的幣別與金額 */
  currency: string;
  amountMinor: number;
  /** 跨幣別清算時的實付紀錄，純顯示 */
  paidCurrency?: string;
  paidAmountMinor?: number;
  paidRate?: number;
  note?: string;
  paidAt: string;
  userId: string;
}

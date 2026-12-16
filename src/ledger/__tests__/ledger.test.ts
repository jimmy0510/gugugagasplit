import type { Expense, GroupSnapshot, Member, Transfer } from '../../data/types';
import { analyzeGroup, overallTone } from '../analyze';
import { expenseBody, transferBody, DELETED_BODY, bodyHash } from '../bodies';
import { canonicalJson, type Canonical } from '../canonical';
import { publicKeyHex } from '../crypto';
import { verifyRevision, type RevisionRow, type Signer } from '../revision';
import { safetyCode } from '../safety-code';
import { baselineBody, entityHeads, nextRevision } from '../writer';

const G = '00000000-0000-4000-8000-000000000001';
const ALICE = '00000000-0000-4000-8000-0000000000a1';
const BOB = '00000000-0000-4000-8000-0000000000b0';
const GHOST = '00000000-0000-4000-8000-0000000000c0';
const E1 = '00000000-0000-4000-8000-0000000000e1';
const T1 = '00000000-0000-4000-8000-0000000000f1';

const signer = (fill: string): Signer => {
  const secretHex = fill.repeat(64);
  return { secretHex, publicHex: publicKeyHex(secretHex) };
};
const aliceKey = signer('1');
const bobKey = signer('2');
const evilKey = signer('3');

const member = (id: string, userId: string | null, name: string): Member => ({
  id,
  groupId: G,
  userId,
  name,
  role: 'editor',
  avatarPath: null,
});

const expense = (amount: number): Expense => ({
  id: E1,
  groupId: G,
  title: '晚餐',
  category: null,
  currency: 'TWD',
  amountMinor: amount,
  splitType: 'equal',
  paidAt: '2026-12-14T10:00:00.000Z',
  createdBy: 'u-alice',
  payers: [{ memberId: ALICE, amountMinor: amount }],
  splits: [
    { memberId: BOB, amountMinor: amount / 2, shareValue: null },
    { memberId: ALICE, amountMinor: amount / 2, shareValue: null },
  ],
});

const transfer: Transfer = {
  id: T1,
  groupId: G,
  fromMemberId: BOB,
  toMemberId: ALICE,
  currency: 'TWD',
  amountMinor: 500,
  paidCurrency: null,
  paidAmountMinor: null,
  paidRate: null,
  note: '',
  paidAt: '2026-12-14T11:00:00Z',
};

const snapshot = (over: Partial<GroupSnapshot> = {}): GroupSnapshot => ({
  group: { id: G, name: '旅行', defaultCurrency: 'TWD', createdBy: 'u-alice', archivedAt: null, backgroundColor: null, backgroundPath: null },
  members: [member(ALICE, 'u-alice', 'Alice'), member(BOB, 'u-bob', 'Bob'), member(GHOST, null, '阿鬼')],
  expenses: [],
  transfers: [],
  receipts: [],
  ...over,
});

/** 模擬每台裝置自己的鏈 */
function device(key: Signer, memberId: string) {
  let chain: { seq: number; revId: string } | null = null;
  let t = 0;
  return (
    rows: RevisionRow[],
    entityType: 'group' | 'member' | 'expense' | 'transfer' | 'baseline',
    entityId: string,
    body: Canonical,
  ): RevisionRow => {
    const row = nextRevision({
      groupId: G,
      entityType,
      entityId,
      authorMemberId: memberId,
      body,
      prevs: entityHeads(rows, entityType, entityId),
      signer: key,
      chain,
      clientTime: `2026-12-14T12:00:${String(t++).padStart(2, '0')}.${key.publicHex.slice(0, 3)}Z`,
    });
    chain = { seq: (chain?.seq ?? 0) + 1, revId: row.id };
    rows.push(row);
    return row;
  };
}

function setup() {
  const rows: RevisionRow[] = [];
  const alice = device(aliceKey, ALICE);
  const bob = device(bobKey, BOB);
  alice(rows, 'group', G, { action: 'create', name: '旅行', currency: 'TWD' });
  alice(rows, 'member', ALICE, { action: 'bind_key', key: aliceKey.publicHex });
  bob(rows, 'member', BOB, { action: 'bind_key', key: bobKey.publicHex });
  return { rows, alice, bob };
}

const asBody = (b: unknown) => b as Canonical;

describe('canonicalJson', () => {
  it('排序鍵、不留空白', () => {
    expect(canonicalJson({ b: 1, a: [true, null, 'x'] })).toBe('{"a":[true,null,"x"],"b":1}');
  });
  it('拒絕小數', () => {
    expect(() => canonicalJson({ rate: 1.5 })).toThrow();
  });
});

describe('修訂', () => {
  it('簽名驗得過，改一個字就驗不過', () => {
    const { rows } = setup();
    expect(verifyRevision(rows[0]).ok).toBe(true);
    const tampered = { ...rows[0], payload: rows[0].payload.replace('旅行', '旅遊') };
    expect(verifyRevision(tampered).ok).toBe(false);
    const resigned = { ...tampered, id: bodyHash(JSON.parse(tampered.payload)) };
    expect(verifyRevision(resigned).ok).toBe(false);
  });

  it('網頁版修訂沒有簽名也算完好', () => {
    const row = nextRevision({
      groupId: G,
      entityType: 'expense',
      entityId: E1,
      authorMemberId: BOB,
      body: asBody(expenseBody(expense(1000), [])),
      prevs: [],
      signer: null,
      chain: null,
    });
    const result = verifyRevision(row);
    expect(result.ok).toBe(true);
    expect(row.source).toBe('web');
  });
});

describe('內容正規化', () => {
  it('伺服器和手機的時間、小數寫法不同也比得起來', () => {
    const local = transferBody({ ...transfer, paidRate: '30.5', note: null });
    const server = transferBody({ ...transfer, paidAt: '2026-12-14T11:00:00+00:00', paidRate: '30.50' });
    expect(canonicalJson(local)).toBe(canonicalJson(server));
  });
});

describe('信任分析', () => {
  it('一切正常時沒有任何警告', () => {
    const { rows, alice } = setup();
    alice(rows, 'expense', E1, asBody(expenseBody(expense(1000), [])));
    const result = analyzeGroup({ rows, viewerKeys: [bobKey.publicHex], snapshot: snapshot({ expenses: [expense(1000)] }) });
    expect(result.entities[E1].status).toBe('signed');
    expect(result.fullyUpgraded).toBe(true);
    expect(overallTone(result)).toBe('ok');
    expect(result.history[E1][0].action).toBe('create');
  });

  it('全員升級後，伺服器偷改金額會變紅，畫面顯示簽名版本', () => {
    const { rows, alice } = setup();
    alice(rows, 'expense', E1, asBody(expenseBody(expense(1000), [])));
    const result = analyzeGroup({ rows, viewerKeys: [bobKey.publicHex], snapshot: snapshot({ expenses: [expense(9000)] }) });
    expect(result.entities[E1].status).toBe('mismatch');
    expect(result.entities[E1].tone).toBe('bad');
    expect(result.display.expenses[0].amountMinor).toBe(1000);
    expect(overallTone(result)).toBe('bad');
  });

  it('還沒全員升級時只標灰色，照伺服器顯示', () => {
    const rows: RevisionRow[] = [];
    const alice = device(aliceKey, ALICE);
    alice(rows, 'member', ALICE, { action: 'bind_key', key: aliceKey.publicHex });
    alice(rows, 'expense', E1, asBody(expenseBody(expense(1000), [])));
    const result = analyzeGroup({ rows, viewerKeys: [aliceKey.publicHex], snapshot: snapshot({ expenses: [expense(1200)] }) });
    expect(result.fullyUpgraded).toBe(false);
    expect(result.entities[E1].status).toBe('unsigned');
    expect(result.entities[E1].tone).toBe('warn');
    expect(result.display.expenses[0].amountMinor).toBe(1200);
  });

  it('修改紀錄寫出改了哪些欄位', () => {
    const { rows, alice, bob } = setup();
    alice(rows, 'expense', E1, asBody(expenseBody(expense(1000), [])));
    bob(rows, 'expense', E1, asBody(expenseBody(expense(1200), [])));
    const result = analyzeGroup({ rows, viewerKeys: [aliceKey.publicHex], snapshot: snapshot({ expenses: [expense(1200)] }) });
    expect(result.history[E1]).toHaveLength(2);
    expect(result.history[E1][1].action).toBe('edit');
    expect(result.history[E1][1].changed).toContain('金額');
    expect(result.history[E1][1].changed).toContain('分攤');
    expect(result.entities[E1].status).toBe('unconfirmed');
  });

  it('簽名刪除後伺服器又把帳變回來，畫面不顯示', () => {
    const { rows, alice } = setup();
    alice(rows, 'expense', E1, asBody(expenseBody(expense(1000), [])));
    alice(rows, 'expense', E1, asBody(DELETED_BODY));
    const result = analyzeGroup({ rows, viewerKeys: [aliceKey.publicHex], snapshot: snapshot({ expenses: [expense(1000)] }) });
    expect(result.entities[E1].status).toBe('mismatch');
    expect(result.display.expenses).toHaveLength(0);
  });

  it('伺服器藏起一筆修訂：裝置序號跳號', () => {
    const { rows, alice } = setup();
    alice(rows, 'expense', E1, asBody(expenseBody(expense(1000), [])));
    alice(rows, 'transfer', T1, asBody(transferBody(transfer)));
    alice(rows, 'expense', E1, asBody(expenseBody(expense(1200), [])));
    const hidden = rows.filter((r) => r.entityType !== 'transfer');
    const result = analyzeGroup({ rows: hidden, viewerKeys: [bobKey.publicHex], snapshot: snapshot({ expenses: [expense(1200)] }) });
    expect(result.problems.missing > 0).toBe(true);
    expect(overallTone(result)).toBe('bad');
  });

  it('伺服器用假金鑰冒充成員簽的帳不算數', () => {
    const { rows } = setup();
    const evil = device(evilKey, BOB);
    evil(rows, 'expense', E1, asBody(expenseBody(expense(2), [])));
    const result = analyzeGroup({ rows, viewerKeys: [aliceKey.publicHex], snapshot: snapshot({ expenses: [expense(2)] }) });
    expect(result.problems.invalid).toBe(1);
    expect(result.entities[E1].status).toBe('unsigned');
  });

  it('偷綁一把新金鑰給既有成員：金鑰顯示未確認', () => {
    const { rows } = setup();
    const evil = device(evilKey, BOB);
    evil(rows, 'member', BOB, { action: 'bind_key', key: evilKey.publicHex });
    const result = analyzeGroup({ rows, viewerKeys: [aliceKey.publicHex], snapshot: snapshot() });
    const statuses = result.members[BOB].keys.map((k) => k.status);
    expect(statuses).toEqual(['unconfirmed', 'unconfirmed']);
  });

  it('核對安全碼後金鑰變成已確認', () => {
    const { rows, alice } = setup();
    alice(rows, 'member', BOB, { action: 'endorse', key: bobKey.publicHex });
    const result = analyzeGroup({ rows, viewerKeys: [aliceKey.publicHex], snapshot: snapshot() });
    expect(result.members[BOB].keys[0].status).toBe('confirmed');
    // Bob 這邊：Alice 是建群組的金鑰，本來就確認
    const fromBob = analyzeGroup({ rows, viewerKeys: [bobKey.publicHex], snapshot: snapshot() });
    expect(fromBob.members[ALICE].keys[0].status).toBe('confirmed');
  });

  it('兩台手機同時改同一筆：標成衝突，伺服器採哪個都不算錯', () => {
    const { rows, alice, bob } = setup();
    alice(rows, 'expense', E1, asBody(expenseBody(expense(1000), [])));
    const base = [...rows];
    const fork: RevisionRow[] = [...base];
    alice(rows, 'expense', E1, asBody(expenseBody(expense(1100), [])));
    bob(fork, 'expense', E1, asBody(expenseBody(expense(1300), [])));
    const all = [...rows, fork[fork.length - 1]];
    const result = analyzeGroup({ rows: all, viewerKeys: [aliceKey.publicHex], snapshot: snapshot({ expenses: [expense(1100)] }) });
    expect(result.entities[E1].conflict).toBe(true);
    expect(result.entities[E1].tone === 'bad').toBe(false);
  });

  it('升級前的舊帳靠基準快照：沒被改就沒事，被改了就標出來', () => {
    const { rows, alice } = setup();
    const before = snapshot({ expenses: [expense(1000)], transfers: [transfer] });
    alice(rows, 'baseline', aliceKey.publicHex, baselineBody(before));
    const ok = analyzeGroup({ rows, viewerKeys: [bobKey.publicHex], snapshot: before });
    expect(ok.entities[E1].status).toBe('baseline');
    expect(overallTone(ok)).toBe('ok');

    const changed = analyzeGroup({ rows, viewerKeys: [bobKey.publicHex], snapshot: snapshot({ expenses: [expense(2000)], transfers: [transfer] }) });
    expect(changed.entities[E1].tone).toBe('bad');

    const gone = analyzeGroup({ rows, viewerKeys: [bobKey.publicHex], snapshot: snapshot({ expenses: [expense(1000)] }) });
    expect(gone.problems.vanished).toBe(1);
  });

  it('伺服器塞進小數金額也不會讓分析當掉', () => {
    const { rows } = setup();
    const result = analyzeGroup({ rows, viewerKeys: [aliceKey.publicHex], snapshot: snapshot({ expenses: [expense(1)] }) });
    expect(result.entities[E1].status).toBe('unsigned');
  });

  it('安全碼與順序無關，是 60 位數字', () => {
    const a = safetyCode([{ memberId: ALICE, key: aliceKey.publicHex }, { memberId: BOB, key: bobKey.publicHex }]);
    const b = safetyCode([{ memberId: BOB, key: bobKey.publicHex }, { memberId: ALICE, key: aliceKey.publicHex }]);
    expect(a).toBe(b);
    expect(a.replace(/ /g, '')).toMatch(/^\d{60}$/);
  });
});

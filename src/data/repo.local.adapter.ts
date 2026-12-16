import { migrate } from './db';
import * as ledger from './ledger.local';
import { deleteGroup, removeMember } from './invites';
import * as local from './repo.local';
import type { Repository } from './repository-types';
import { kick, registerLedgerHooks, start as startSync, syncNow } from './sync/engine';
import { repairLegacyDeletes } from './sync/outbox';

/**
 * 把 repo.local 的同步函式包成 Repository 介面（非同步）。
 *
 * 本地寫入本來就是同步的 SQLite 交易，包成 Promise 只是為了讓
 * UI 兩個平台共用同一組呼叫方式；不會因此變慢。
 */
const adapter: Repository = {
  async init() {
    migrate();
    // 舊版把軟刪除排成殘缺的 upsert，那種操作會永遠失敗並堵住整個佇列。
    // 必須在啟動同步「之前」改寫掉，否則第一輪推送又會卡在同一筆。
    repairLegacyDeletes();
    ledger.initLedger();
    registerLedgerHooks({
      // 簽名只是附加的保護：這幾步出任何錯都只記 log，不能讓記帳的同步停下來
      beforePull: () => {
        try {
          ledger.observeLocal(local.loadGroup);
        } catch (err) {
          console.warn('記錄看過的版本失敗', err);
        }
      },
      push: async () => {
        try {
          await ledger.pushRevisions();
        } catch (err) {
          console.warn('送出簽名修訂失敗', err);
        }
      },
      pull: async () => {
        try {
          await ledger.pullRevisions();
        } catch (err) {
          // 伺服器還沒有 ledger_revisions 表（遷移還沒套用）也會走到這裡
          console.warn('拉取簽名修訂失敗', err);
        }
      },
      afterPull: () => {
        try {
          ledger.observeLocal(local.loadGroup);
          ledger.bootstrapGroups(local.loadGroup);
        } catch (err) {
          console.warn('建立簽名基準失敗', err);
        }
      },
    });
    startSync();
  },

  // 原生端讀的是本地 SQLite，所以要先讓同步引擎把變更拉進來。
  // 等它跑完再回來，呼叫端才有辦法知道「刷新完了」。
  async refresh() {
    await syncNow();
  },

  async listGroups() {
    return local.listGroups();
  },

  async newestActivityGroupId() {
    return local.newestActivityGroupId();
  },

  async loadGroup(groupId) {
    const snapshot = local.loadGroup(groupId);
    if (!snapshot) return null;
    // 畫面和結餘用對照過簽名的版本：全員升級後，伺服器上被偷改的帳
    // 會改回最後一個簽名版本顯示，並標出來
    const integrity = ledger.integrityOf(snapshot);
    return integrity ? { ...integrity.display, integrity } : snapshot;
  },

  async loadHistory(groupId, entityId) {
    const snapshot = local.loadGroup(groupId);
    const integrity = snapshot ? ledger.integrityOf(snapshot) : null;
    return {
      signed: integrity?.history[entityId] ?? [],
      seen: ledger.localHistoryOf(entityId),
    };
  },

  async endorseKeys(groupId, bindings) {
    const n = ledger.endorseKeys(groupId, bindings);
    kick();
    return n;
  },

  devicePublicKey() {
    return ledger.devicePublicKey();
  },

  async createGroup(input) {
    return local.createGroup(input);
  },

  async addMember(input) {
    return local.addMember(input);
  },

  async updateGroup(groupId, patch) {
    const { backgroundColor, backgroundPath, ...rest } = patch;
    // 背景直接寫伺服器（理由見 updateGroupBackground），其他欄位照常走本地 + 佇列
    if (backgroundColor !== undefined || backgroundPath !== undefined) {
      await local.updateGroupBackground(groupId, { backgroundColor, backgroundPath });
    }
    if (rest.name !== undefined || rest.defaultCurrency !== undefined) {
      local.updateGroup(groupId, rest);
    }
  },

  async saveExpense(input) {
    return local.saveExpense(input);
  },

  async deleteExpense(expenseId, groupId) {
    local.deleteExpense(expenseId, groupId);
  },

  async saveTransfer(input) {
    return local.saveTransfer(input);
  },

  async deleteTransfer(transferId, groupId) {
    local.deleteTransfer(transferId, groupId);
  },

  async attachReceipt(input) {
    local.attachReceipt(input);
  },

  async removeReceipt(receiptId, groupId) {
    local.removeReceipt(receiptId, groupId);
  },

  createInvite: local.createInvite,
  joinByCode: local.joinByCode,

  async removeMember(memberId) {
    await removeMember(memberId);
    // 移除是伺服器端做的，本地那列還在。踢一輪同步把它拉回來，
    // 不然畫面上那個人要等到下次同步才消失。
    kick();
  },

  async deleteGroup(groupId) {
    await deleteGroup(groupId);
    // 伺服器答應了才動本地，順序反過來的話被拒絕時畫面會少一個群組
    local.markGroupDeleted(groupId);
  },
};

export default adapter;

import { useState } from 'react';
import { View } from 'react-native';

import type { EntityIntegrity, GroupIntegrity, HistoryEntry } from '@/ledger/analyze';
import { overallTone } from '@/ledger/analyze';
import { safetyCode } from '@/ledger/safety-code';
import { repository, useEntityHistory } from '@/data/repository';
import type { Member } from '@/data/types';
import { Banner, Body, Button, Caption, Card, Divider, Heading, Label, Mono } from '@/ui/components';
import { formatDate } from '@/ui/format';
import { spacing } from '@/ui/theme';

/**
 * 帳目簽名在畫面上的樣子。
 *
 * 原則：沒事的時候安靜。大部分的帳都是 ✓，列表上不必每筆都標，
 * 只有對不上、有兩個版本、紀錄缺一段時才在該筆底下提一句。
 * 細節（誰在什麼時候改了哪幾個欄位）放在那筆帳的「修改紀錄」裡。
 */

/** 列表上那一筆底下的小字；沒事就回傳 null */
export function EntityMark({ entity }: { entity: EntityIntegrity | undefined }) {
  if (!entity) return null;
  const notes: string[] = [];
  if (entity.status === 'mismatch') {
    notes.push(entity.tone === 'bad' ? '跟簽名紀錄對不上' : '跟最後一次簽名的版本不同');
  }
  if (entity.shownFromSignature) notes.push('畫面顯示的是有簽名的版本');
  if (entity.conflict) notes.push('有兩個人同時改過，顯示其中一版');
  if (entity.gap) notes.push('修改紀錄少了一段');
  if (entity.status === 'web' && notes.length === 0) return <Caption>網頁版，未簽名</Caption>;
  if (notes.length === 0) return null;
  return <Caption tone={entity.tone === 'bad' ? 'negative' : 'dim'}>{notes.join(' · ')}</Caption>;
}

/** 群組頁要不要放提醒（外層用來決定要不要留間距） */
export function needsIntegrityBanner(integrity: GroupIntegrity | undefined): boolean {
  if (!integrity) return false;
  const tone = overallTone(integrity);
  return tone === 'warn' || tone === 'bad';
}

/** 群組頁上方的提醒；全部正常時不顯示 */
export function IntegrityBanner({ integrity }: { integrity: GroupIntegrity | undefined }) {
  if (!integrity || !needsIntegrityBanner(integrity)) return null;
  const tone = overallTone(integrity);

  const p = integrity.problems;
  const mismatched = Object.values(integrity.entities).filter((e) => e.status === 'mismatch').length;
  const parts: string[] = [];
  if (mismatched > 0) parts.push(`${mismatched} 筆帳跟簽名紀錄對不上`);
  if (p.invalid > 0) parts.push(`${p.invalid} 筆簽名驗不過`);
  if (p.missing > 0 || p.vanished > 0) parts.push('有修改紀錄不見了');
  if (p.forked > 0 || p.keyClash > 0) parts.push('有手機的紀錄出現兩條分岔');

  if (tone === 'bad') {
    return (
      <Banner>
        {`${parts.join('、')}。帳可能在伺服器上被改過，對不上的那幾筆先顯示有簽名的版本。點開那筆帳可以看修改紀錄。`}
      </Banner>
    );
  }
  // 還有成員沒裝新版或用網頁版：對不上可能只是他們改的，不嚇人，只提一句
  return (
    <Caption>
      {`${parts.join('、') || '有些帳還沒有簽名'}。還有成員用舊版 App 或網頁版，可能只是他們改的；點開那筆帳可以看修改紀錄。`}
    </Caption>
  );
}

const ACTION_LABEL: Record<HistoryEntry['action'], string> = {
  create: '新增',
  edit: '修改',
  delete: '刪除',
};

const TRUST_LABEL: Record<HistoryEntry['trust'], string> = {
  signed: '✓ 已簽名',
  unconfirmed: '簽名（金鑰還沒核對）',
  web: '網頁版，未簽名',
};

/** 編輯畫面底部的「修改紀錄」 */
export function HistoryCard({
  groupId,
  entityId,
  nameOf,
}: {
  groupId: string;
  entityId: string;
  nameOf: (memberId: string) => string;
}) {
  const { data } = useEntityHistory(groupId, entityId);
  if (!data || (data.signed.length === 0 && data.seen.length === 0)) return null;

  return (
    <Card>
      <Label>修改紀錄</Label>
      <View style={{ marginTop: spacing.sm }}>
        {data.signed.length === 0 ? (
          <Caption>這筆帳還沒有簽名紀錄（升級前記的，或還沒同步）。</Caption>
        ) : (
          [...data.signed].reverse().map((entry, index) => (
            <View key={entry.id} style={{ marginTop: index === 0 ? 0 : spacing.sm }}>
              <Caption>
                {`${formatDate(entry.time)} · ${nameOf(entry.authorMemberId)}${ACTION_LABEL[entry.action]}`}
                {entry.changed.length > 0 ? `：${entry.changed.join('、')}` : ''}
              </Caption>
              <Caption tone={entry.trust === 'signed' ? 'positive' : 'dim'}>
                {TRUST_LABEL[entry.trust]}
              </Caption>
            </View>
          ))
        )}
      </View>
      {data.seen.length > 1 ? (
        <View style={{ marginTop: spacing.md }}>
          <Divider />
          <View style={{ marginTop: spacing.sm }}>
            <Caption>{`這支手機看過這筆帳的 ${data.seen.length} 個版本，最早是 ${formatDate(data.seen[0].seenAt)}。`}</Caption>
          </View>
        </View>
      ) : null}
    </Card>
  );
}

/**
 * 群組頁的「帳目簽名」卡：每個人的金鑰狀態 + 安全碼。
 *
 * 每支手機第一次用新版時會自己產生一把金鑰並登記在群組裡，但伺服器可以
 * 偷塞一把假的。所以要大家見面或用別的管道比一次安全碼：數字一樣，
 * 代表每個人看到的金鑰都一樣，按「我核對過了」之後，這些金鑰簽的帳就算可信。
 */
export function KeysCard({
  groupId,
  integrity,
  members,
}: {
  groupId: string;
  integrity: GroupIntegrity | undefined;
  members: Member[];
}) {
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const canEndorse = repository.devicePublicKey() !== null;

  if (!integrity) {
    return (
      <Card>
        <Heading>帳目簽名</Heading>
        <Caption>這個群組還沒有簽名紀錄。成員用新版 App 記帳後就會開始。</Caption>
      </Card>
    );
  }

  const code = safetyCode(integrity.bindings);
  const unconfirmed = integrity.bindings.filter((b) =>
    integrity.members[b.memberId]?.keys.some((k) => k.key === b.key && k.status === 'unconfirmed'),
  );

  return (
    <Card>
      <Heading>帳目簽名</Heading>
      {members.map((member) => {
        const keys = integrity.members[member.id]?.keys ?? [];
        const confirmed = keys.filter((k) => k.status === 'confirmed').length;
        const status =
          keys.length === 0
            ? member.userId
              ? '還沒有金鑰（舊版 App 或網頁版）'
              : '沒有帳號，不需要金鑰'
            : confirmed === keys.length
              ? '✓ 已核對'
              : '金鑰還沒核對';
        return (
          <View key={member.id} style={{ marginTop: spacing.sm }}>
            <Body>{member.name}</Body>
            <Caption tone={status.startsWith('✓') ? 'positive' : 'dim'}>
              {keys.length > 1 ? `${status}（${keys.length} 支手機）` : status}
            </Caption>
          </View>
        );
      })}

      {integrity.bindings.length > 0 ? (
        <View style={{ marginTop: spacing.md }}>
          <Divider />
          <View style={{ marginTop: spacing.md }}>
            <Label>安全碼</Label>
            <View style={{ marginTop: spacing.xs }}>
              <Mono size={15}>{code}</Mono>
            </View>
            <View style={{ marginTop: spacing.sm }}>
              <Caption>
                請大家當面或用別的管道比對這串數字。完全一樣，就代表每個人看到的金鑰都一樣，沒有被偷換。
              </Caption>
            </View>
          </View>
          {unconfirmed.length > 0 ? (
            <View style={{ marginTop: spacing.md }}>
              {canEndorse ? (
                <Button
                  label="我核對過了"
                  busy={busy}
                  onPress={async () => {
                    setBusy(true);
                    try {
                      const n = await repository.endorseKeys(groupId, unconfirmed);
                      setDone(n > 0 ? `已確認 ${n} 把金鑰` : '沒有需要確認的金鑰');
                    } catch (err) {
                      setDone(err instanceof Error ? err.message : String(err));
                    } finally {
                      setBusy(false);
                    }
                  }}
                />
              ) : (
                <Caption>網頁版沒有金鑰，要在手機 App 上按「我核對過了」。</Caption>
              )}
              {done ? (
                <View style={{ marginTop: spacing.xs }}>
                  <Caption>{done}</Caption>
                </View>
              ) : null}
            </View>
          ) : null}
        </View>
      ) : null}
    </Card>
  );
}

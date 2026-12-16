import * as Clipboard from 'expo-clipboard';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { Platform, Pressable, Share, Text, View } from 'react-native';

import { COMMON_CURRENCIES, computeNetBalances, currenciesOf, formatWithCurrency } from '@/domain';
import { pickAndUploadGroupBackground, removeGroupBackgroundFile } from '@/data/group-backgrounds';
import { inviteLinkFor } from '@/data/invites';
import { useGroupRealtime } from '@/data/realtime';
import { repository, useGroup } from '@/data/repository';
import { getUserId } from '@/data/supabase';
import type { GroupPatch } from '@/data/types';
import {
  Banner,
  Body,
  Button,
  Caption,
  Card,
  Divider,
  Field,
  Heading,
  Label,
  Loading,
  Row,
  Screen,
  Segmented,
  Title,
} from '@/ui/components';
import { Avatar, AvatarUrlProvider } from '@/ui/Avatar';
import { BACKGROUND_PRESETS, GroupBackground, GroupTheme, normalizeHex } from '@/ui/GroupBackground';
import { KeysCard } from '@/ui/integrity';
import { QrCode } from '@/ui/QrCode';
import { radius, spacing, useTheme } from '@/ui/theme';

export default function MembersScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data: snapshot, loading, reload } = useGroup(id);

  // 其他成員改了東西，畫面自己更新，不用手動重整
  useGroupRealtime(id);

  const [newName, setNewName] = useState('');
  // null = 使用者還沒動過，顯示伺服器上的名字。存檔後歸零，重新跟著伺服器走。
  const [groupName, setGroupName] = useState<string | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [inviteCode, setInviteCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [showQr, setShowQr] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [hexDraft, setHexDraft] = useState('');
  // 哪個背景操作正在跑：一次只做一件，免得照片還在上傳就又點了顏色
  const [bgBusy, setBgBusy] = useState<'color' | 'photo' | 'preset' | null>(null);

  if (loading && !snapshot) return <Screen><Loading /></Screen>;
  if (!snapshot) return <Screen><Banner>找不到群組</Banner></Screen>;

  const myUserId = getUserId();

  // 名稱輸入框的當前值：使用者動過就用他打的，沒動過就跟著伺服器
  const nameDraft = groupName ?? snapshot.group.name;

  /**
   * 換背景。顏色和照片二選一，所以每次都兩個欄位一起寫。
   *
   * 寫成功之後才刪舊照片——順序反過來的話，寫入失敗時群組會指向一張已經不存在的圖。
   * 寫入失敗而且這次是剛上傳的新照片，就把新照片刪掉，不留孤兒檔案。
   * 回傳是否成功，讓呼叫端決定要不要清掉輸入框。
   */
  const applyBackground = async (
    patch: Required<Pick<GroupPatch, 'backgroundColor' | 'backgroundPath'>>,
    busyKind: 'color' | 'preset' | null = 'preset',
  ): Promise<boolean> => {
    const previousPath = snapshot.group.backgroundPath;
    if (busyKind) setBgBusy(busyKind);
    setError(null);
    try {
      await repository.updateGroup(snapshot.group.id, patch);
      if (previousPath && previousPath !== patch.backgroundPath) {
        void removeGroupBackgroundFile(previousPath);
      }
      reload();
      return true;
    } catch (err) {
      if (patch.backgroundPath && patch.backgroundPath !== previousPath) {
        void removeGroupBackgroundFile(patch.backgroundPath);
      }
      setError(err instanceof Error ? err.message : String(err));
      return false;
    } finally {
      if (busyKind) setBgBusy(null);
    }
  };

  /** 產生邀請碼。withQr：按的是「產生 QR Code」，產生完直接把 QR Code 攤開 */
  const createInvite = async (withQr: boolean) => {
    setBusy(true);
    setShowQr(withQr);
    setError(null);
    try {
      setInviteCode(await repository.createInvite(snapshot.group.id, myUserId));
      setCopied(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  // 只有群組建立者能移除成員（伺服器端也會再擋一次）
  const me = snapshot.members.find((m) => m.userId === myUserId);
  const isOwner = me?.role === 'owner';

  // 誰結清了、誰還沒——畫面要先講清楚，不能讓人按了才知道不行
  const { balances } = computeNetBalances(
    snapshot.expenses.map((e) => ({
      id: e.id,
      currency: e.currency,
      payers: e.payers,
      splits: e.splits,
    })),
    snapshot.transfers,
    snapshot.members.map((m) => m.id),
  );

  return (
    <GroupTheme group={snapshot.group}>
    <AvatarUrlProvider members={snapshot.members}>
    <Screen>
      <Stack.Screen options={{ title: `${snapshot.group.name} · 群組` }} />

      <Title>群組</Title>
      <Card>
        <Heading>成員</Heading>
        {snapshot.members.map((member, index) => {
          const owing = currenciesOf(balances[member.id]);
          const settled = owing.length === 0;
          const canRemove = isOwner && member.role !== 'owner';

          return (
            <View key={member.id} style={{ gap: spacing.xs }}>
              {index > 0 ? <Divider /> : null}
              <Row>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md, flex: 1 }}>
                  <Avatar name={member.name} avatarPath={member.avatarPath} />
                  <View>
                    <Body>{member.name}</Body>
                    <Caption>
                      {member.role === 'owner'
                        ? '建立者'
                        : member.userId === myUserId
                          ? '你'
                          : member.userId
                            ? '已加入'
                            : '尚未使用 App'}
                    </Caption>
                  </View>
                </View>
                <View style={{ alignItems: 'flex-end' }}>
                  {settled ? (
                    <Caption>已結清</Caption>
                  ) : (
                    owing.map((c) => {
                      const amount = balances[member.id][c];
                      return (
                        // 應收綠、應付紅，跟群組頁的結餘同一套顏色
                        <Caption key={c} tone={amount > 0 ? 'positive' : 'negative'}>
                          {`${amount > 0 ? '應收 ' : '應付 '}${formatWithCurrency(Math.abs(amount), c)}`}
                        </Caption>
                      );
                    })
                  )}
                </View>
              </Row>

              {canRemove ? (
                <View style={{ marginTop: spacing.xs }}>
                  {removing === member.id ? (
                    <View>
                      <Caption>{`確定把「${member.name}」移出群組？他過去的帳目會保留。`}</Caption>
                      <View style={{ marginTop: spacing.sm }}>
                        <Row>
                          <View style={{ flex: 1 }}>
                            <Button label="取消" variant="secondary" onPress={() => setRemoving(null)} />
                          </View>
                          <View style={{ flex: 1 }}>
                            <Button
                              label="移出群組"
                              variant="danger"
                              busy={busy}
                              onPress={async () => {
                                setBusy(true);
                                setError(null);
                                try {
                                  await repository.removeMember(member.id);
                                  setRemoving(null);
                                  reload();
                                } catch (err) {
                                  setError(err instanceof Error ? err.message : String(err));
                                } finally {
                                  setBusy(false);
                                }
                              }}
                            />
                          </View>
                        </Row>
                      </View>
                    </View>
                  ) : settled ? (
                    <Button
                      label="移出群組"
                      variant="secondary"
                      onPress={() => setRemoving(member.id)}
                    />
                  ) : (
                    <Caption>帳還沒結清，結清後才能移出群組。</Caption>
                  )}
                </View>
              ) : null}
            </View>
          );
        })}

        {/* 新增成員與邀請放在成員清單底下：都是「讓群組多一個人」，跟名單放在一起比較好找 */}
        <Divider strong />
        <Label>新增一個人</Label>
        <Caption>朋友不用註冊也能被記帳，之後他用邀請碼加入時再自己建立帳號。</Caption>
        <Field label="名字" value={newName} onChangeText={setNewName} placeholder="例如：阿華" maxLength={20} />
        <Button
          label="新增"
          busy={busy}
          disabled={newName.trim().length === 0}
          onPress={async () => {
            setBusy(true);
            setError(null);
            try {
              await repository.addMember({ groupId: snapshot.group.id, name: newName.trim() });
              setNewName('');
              reload();
            } catch (err) {
              setError(err instanceof Error ? err.message : String(err));
            } finally {
              setBusy(false);
            }
          }}
        />
        <Divider strong />
        <Label>邀請朋友加入</Label>
        {inviteCode ? (
          <View>
            <Label>邀請連結</Label>
            <View style={{ marginTop: spacing.sm }}>
              <Body style={{ fontSize: 14 }}>{inviteLinkFor(inviteCode)}</Body>
            </View>
            {showQr ? (
              <View style={{ marginTop: spacing.md, alignItems: 'center' }}>
                <QrCode value={inviteLinkFor(inviteCode)} size={220} />
                <View style={{ marginTop: spacing.sm }}>
                  <Caption>對方用手機相機掃這個 QR Code，就會打開同一個邀請連結。</Caption>
                </View>
              </View>
            ) : null}
            <View style={{ marginTop: spacing.md }}>
              <Button
                label={showQr ? '收起 QR Code' : '顯示 QR Code'}
                variant="secondary"
                onPress={() => setShowQr((v) => !v)}
              />
            </View>
            <View style={{ marginTop: spacing.md }}>
              <Button
                label="分享連結"
                onPress={async () => {
                  const link = inviteLinkFor(inviteCode);
                  const message = `加入「${snapshot.group.name}」一起分帳：
${link}`;
                  try {
                    if (Platform.OS === 'web') {
                      // 手機瀏覽器有原生分享；桌機沒有就退回複製
                      const nav = globalThis.navigator as Navigator & {
                        share?: (data: { title?: string; text?: string; url?: string }) => Promise<void>;
                      };
                      if (nav?.share) {
                        await nav.share({ title: snapshot.group.name, text: message, url: link });
                      } else {
                        await Clipboard.setStringAsync(link);
                        setCopied(true);
                      }
                    } else {
                      await Share.share({ message });
                    }
                  } catch {
                    // 使用者按取消不算錯誤，不用提示
                  }
                }}
              />
            </View>
            <View style={{ marginTop: spacing.sm }}>
              <Button
                label={copied ? '已複製連結' : '複製連結'}
                variant="secondary"
                onPress={async () => {
                  await Clipboard.setStringAsync(inviteLinkFor(inviteCode));
                  setCopied(true);
                }}
              />
            </View>
            <View style={{ marginTop: spacing.lg }}>
              <Label>或直接給邀請碼</Label>
              <View style={{ marginTop: spacing.xs }}>
                <Title>{inviteCode}</Title>
              </View>
              <View style={{ marginTop: spacing.xs }}>
                <Caption>已經裝了 App 的朋友，在 App 裡輸入這組碼加入比較好。</Caption>
              </View>
            </View>
          </View>
        ) : (
          <View>
            <Caption>
              產生一組邀請連結傳給朋友。他們點開後填名字、確認要加入的群組就完成了，
              不必先安裝任何東西。需要連線。
            </Caption>
            <View style={{ marginTop: spacing.md }}>
              <Button
                label="產生邀請連結"
                busy={busy && !showQr}
                disabled={busy}
                onPress={() => void createInvite(false)}
              />
            </View>
            <View style={{ marginTop: spacing.sm }}>
              <Button
                label="產生 QR Code"
                variant="secondary"
                busy={busy && showQr}
                disabled={busy}
                onPress={() => void createInvite(true)}
              />
            </View>
          </View>
        )}
      </Card>

      <Card>
        <Heading>群組名稱</Heading>
        <GroupBackground
          name={nameDraft.trim() || snapshot.group.name}
          backgroundColor={snapshot.group.backgroundColor}
          backgroundPath={snapshot.group.backgroundPath}
        />
        <Field
          label="名稱"
          value={nameDraft}
          onChangeText={setGroupName}
          placeholder="例如：日本旅遊"
          maxLength={40}
        />
        <Button
          label="改名"
          busy={renaming}
          disabled={nameDraft.trim().length === 0 || nameDraft.trim() === snapshot.group.name}
          onPress={async () => {
            setRenaming(true);
            setError(null);
            try {
              await repository.updateGroup(snapshot.group.id, {
                name: nameDraft.trim(),
              });
              // 交還給伺服器的值，免得存檔後畫面停在本地那份
              setGroupName(null);
              reload();
            } catch (err) {
              setError(err instanceof Error ? err.message : String(err));
            } finally {
              setRenaming(false);
            }
          }}
        />
        <Caption>群組裡的每個人都會看到新名字。</Caption>

        <Divider strong />
        <Label>背景</Label>
        <Caption>選一個顏色或上傳一張照片，整個群組的畫面都會換成它的色系；照片會鋪滿整頁當背景，建議用直式的。顏色和照片一次只能用一種。</Caption>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginRight: -spacing.sm }}>
          <Swatch
            label="無"
            color={null}
            selected={!snapshot.group.backgroundColor && !snapshot.group.backgroundPath}
            onPress={() => {
              if (bgBusy === null) void applyBackground({ backgroundColor: null, backgroundPath: null });
            }}
          />
          {BACKGROUND_PRESETS.map((color) => (
            <Swatch
              key={color}
              color={color}
              selected={!snapshot.group.backgroundPath && snapshot.group.backgroundColor === color}
              onPress={() => {
                if (bgBusy === null) void applyBackground({ backgroundColor: color, backgroundPath: null });
              }}
            />
          ))}
        </View>
        <Field
          label="自訂色碼"
          hint="例如 #E8A87C"
          value={hexDraft}
          onChangeText={setHexDraft}
          placeholder="#RRGGBB"
          autoCapitalize="characters"
          autoCorrect={false}
          maxLength={7}
        />
        <Button
          label="套用這個顏色"
          variant="secondary"
          busy={bgBusy === 'color'}
          disabled={bgBusy !== null || hexDraft.trim().length === 0}
          onPress={() => {
            const color = normalizeHex(hexDraft);
            if (!color) {
              setError('色碼要是 6 位的十六進位數字，例如 #E8A87C。');
              return;
            }
            void applyBackground({ backgroundColor: color, backgroundPath: null }, 'color').then(
              (ok) => {
                if (ok) setHexDraft('');
              },
            );
          }}
        />
        <Button
          label={snapshot.group.backgroundPath ? '換一張背景照片' : '上傳背景照片'}
          variant="secondary"
          busy={bgBusy === 'photo'}
          disabled={bgBusy !== null}
          onPress={async () => {
            setBgBusy('photo');
            setError(null);
            let uploaded: string | null = null;
            try {
              uploaded = await pickAndUploadGroupBackground(snapshot.group.id);
              if (!uploaded) return; // 使用者取消
              await applyBackground({ backgroundColor: null, backgroundPath: uploaded }, null);
            } catch (err) {
              setError(err instanceof Error ? err.message : String(err));
            } finally {
              setBgBusy(null);
            }
          }}
        />
        <Caption>照片會先壓縮再上傳（寬 1600px 以內），需要連線。</Caption>
      </Card>

      <Card>
        <Heading>主幣別</Heading>
        <Caption>
          新增支出時預設用這個幣別，群組頁的結餘也以它排序。
          換幣別不會動到任何既有帳目——每筆支出都留在它記帳時的幣別裡。
        </Caption>
        <View style={{ marginTop: spacing.md }}>
          <Segmented
            options={COMMON_CURRENCIES.slice(0, 6).map((c) => ({ value: c, label: c }))}
            value={snapshot.group.defaultCurrency}
            onChange={(currency) => {
              setError(null);
              repository
                .updateGroup(snapshot.group.id, { defaultCurrency: currency })
                .then(reload)
                .catch((err: unknown) =>
                  setError(err instanceof Error ? err.message : String(err)),
                );
            }}
          />
        </View>
      </Card>

      <KeysCard groupId={snapshot.group.id} integrity={snapshot.integrity} members={snapshot.members} />

      {isOwner ? (
        <Card>
          <Heading>刪除群組</Heading>
          {confirmDelete ? (
            <>
              <Caption>
                {`確定刪除「${snapshot.group.name}」？群組會從所有成員的清單裡消失，裡面的帳目也一起帶走。`}
              </Caption>
              <Row>
                <View style={{ flex: 1 }}>
                  <Button label="取消" variant="secondary" onPress={() => setConfirmDelete(false)} />
                </View>
                <View style={{ flex: 1 }}>
                  <Button
                    label="確定刪除"
                    busy={busy}
                    onPress={async () => {
                      setBusy(true);
                      setError(null);
                      try {
                        await repository.deleteGroup(snapshot.group.id);
                        // 順便踢一下同步，把其他人這段時間的變更也一起拉回來。
                        // 不等它——這次刪除本身資料層已經先寫進本地了。
                        void repository.refresh();
                        router.replace('/');
                      } catch (err) {
                        setError(err instanceof Error ? err.message : String(err));
                        setBusy(false);
                      }
                    }}
                  />
                </View>
              </Row>
            </>
          ) : (
            <>
              <Caption>只有你（建立者）看得到這個按鈕。刪掉之後所有成員都會看不到這個群組。</Caption>
              <Button label="刪除群組" variant="secondary" onPress={() => setConfirmDelete(true)} />
            </>
          )}
        </Card>
      ) : null}

      {error ? <Banner>{error}</Banner> : null}
    </Screen>
    </AvatarUrlProvider>
    </GroupTheme>
  );
}

/** 一顆可選的色票。null 代表「不用背景」 */
function Swatch({
  color,
  label,
  selected,
  onPress,
}: {
  color: string | null;
  label?: string;
  selected: boolean;
  onPress: () => void;
}) {
  const t = useTheme();
  const size = 36;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={color ?? '不用背景'}
      accessibilityState={{ selected }}
      hitSlop={4}
      style={({ pressed }) => ({
        width: size + 6,
        height: size + 6,
        marginRight: spacing.sm,
        marginBottom: spacing.sm,
        borderRadius: radius.pill,
        borderWidth: 2,
        // 選中的那顆外圍一圈主色，沒選中的留同寬的透明圈，切換時不會跳動
        borderColor: selected ? t.text : 'transparent',
        alignItems: 'center',
        justifyContent: 'center',
        opacity: pressed ? 0.6 : 1,
      })}>
      <View
        style={{
          width: size,
          height: size,
          borderRadius: radius.pill,
          backgroundColor: color ?? t.surfaceAlt,
          alignItems: 'center',
          justifyContent: 'center',
        }}>
        {label ? (
          <Text style={{ color: t.textDim, fontSize: 12, fontWeight: '600' }}>{label}</Text>
        ) : null}
      </View>
    </Pressable>
  );
}

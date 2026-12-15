import { useEffect, useState } from 'react';
import { Modal, Platform, View } from 'react-native';

import { fetchLatestRelease, RELEASES_PAGE } from '@/data/latest-release';

import { Body, Button, Caption, Heading, Row } from './components';
import { deviceKindOf, megabytes, type DeviceKind } from './device-kind';
import { radius, spacing, useTheme } from './theme';

/**
 * 從邀請連結打開網頁時，依手機系統問一次要不要裝 App。
 *
 * - Android：同意就直接開始下載最新版 APK（GitHub Releases 上最新的那個 .apk）。
 * - iOS：瀏覽器沒有任何 API 能替使用者「加到主畫面」，這是 Safari 刻意不開放的。
 *   所以同意之後改成一步一步告訴他按哪裡，這是做得到的極限。
 *
 * 只在網頁版、手機上、而且不是已經從主畫面開啟時才問；按過「不用了」這個分頁就不再問。
 *
 * 加入群組的身分是跟著「這個 App／這個網頁」走的：在瀏覽器裡加入，App 和主畫面版都看不到。
 * 所以兩邊都提醒他：裝好之後在那裡用邀請碼加入。
 */

const DISMISS_KEY = 'gugugagasplit.install-prompt-dismissed';

interface Apk {
  url: string;
  size: number | null;
}

function currentDeviceKind(): DeviceKind {
  if (Platform.OS !== 'web') return 'other';
  const nav = globalThis.navigator as (Navigator & { standalone?: boolean }) | undefined;
  if (!nav) return 'other';

  // 已經是從主畫面開的（獨立視窗模式），就不用再問了
  const standalone =
    nav.standalone === true ||
    (typeof globalThis.matchMedia === 'function' &&
      globalThis.matchMedia('(display-mode: standalone)').matches);
  if (standalone) return 'other';

  return deviceKindOf(nav.userAgent ?? '', nav.maxTouchPoints ?? 0);
}

function dismissedThisSession(): boolean {
  try {
    return globalThis.sessionStorage?.getItem(DISMISS_KEY) === '1';
  } catch {
    return false;
  }
}

function rememberDismissed(): void {
  try {
    globalThis.sessionStorage?.setItem(DISMISS_KEY, '1');
  } catch {
    // 無痕模式可能寫不進去，頂多下次再問一次
  }
}

/** 找最新版 APK 的下載網址。查不到就退回 Releases 頁面，讓他自己點 */
async function latestApk(): Promise<Apk> {
  const release = await fetchLatestRelease();
  if (release?.apkUrl) return { url: release.apkUrl, size: release.apkSize };
  return { url: RELEASES_PAGE, size: null };
}

export function InstallPrompt({ inviteCode }: { inviteCode: string }) {
  const t = useTheme();
  const [kind] = useState<DeviceKind>(currentDeviceKind);
  const [open, setOpen] = useState(() => kind !== 'other' && !dismissedThisSession());
  const [iosSteps, setIosSteps] = useState(false);
  const [apk, setApk] = useState<Apk | null>(null);
  const [downloading, setDownloading] = useState(false);

  // 先查好下載網址，按下同意時就能直接開始下載
  useEffect(() => {
    if (kind === 'android' && open) void latestApk().then(setApk);
  }, [kind, open]);

  if (kind === 'other' || !open) return null;

  const close = () => {
    rememberDismissed();
    setOpen(false);
  };

  const downloadApk = async () => {
    setDownloading(true);
    const target = apk ?? (await latestApk());
    // 直接導向 .apk 的網址，Android 的瀏覽器會把它當成下載
    globalThis.location.href = target.url;
    rememberDismissed();
    setDownloading(false);
    setOpen(false);
  };

  return (
    <Modal visible transparent animationType="fade" onRequestClose={close}>
      <View
        style={{
          flex: 1,
          backgroundColor: 'rgba(0,0,0,0.45)',
          alignItems: 'center',
          justifyContent: 'center',
          padding: spacing.xl,
        }}>
        <View
          style={{
            width: '100%',
            maxWidth: 380,
            backgroundColor: t.surface,
            borderRadius: radius.lg,
            padding: spacing.xl,
          }}>
          {kind === 'android' ? (
            <>
              <Heading>要下載 Android App 嗎？</Heading>
              <View style={{ marginTop: spacing.sm }}>
                <Body dim>
                  {`App 版可以離線記帳、收到通知。${
                    apk?.size ? `檔案約 ${megabytes(apk.size)}，` : ''
                  }裝好之後打開 App，用邀請碼 ${inviteCode} 加入。`}
                </Body>
              </View>
              <View style={{ marginTop: spacing.sm }}>
                <Caption>安裝時手機可能會問是否允許安裝這個來源的 App，選允許才裝得起來。</Caption>
              </View>
              <View style={{ marginTop: spacing.lg }}>
                <Row>
                  <View style={{ flex: 1 }}>
                    <Button label="不用了" variant="secondary" onPress={close} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Button label="下載" busy={downloading} onPress={() => void downloadApk()} />
                  </View>
                </Row>
              </View>
            </>
          ) : iosSteps ? (
            <>
              <Heading>這樣加到主畫面</Heading>
              <View style={{ marginTop: spacing.sm }}>
                <Body>1. 點瀏覽器的「分享」按鈕（方框加向上箭頭，Safari 在畫面最下面）</Body>
                <Body>2. 往下找，點「加入主畫面」</Body>
                <Body>3. 右上角點「新增」</Body>
              </View>
              <View style={{ marginTop: spacing.sm }}>
                <Caption>
                  {`iPhone 不允許網頁自己加到主畫面，只能照上面三步做。加好之後從主畫面打開，用邀請碼 ${inviteCode} 加入——主畫面版跟瀏覽器裡的是分開的。`}
                </Caption>
              </View>
              <View style={{ marginTop: spacing.lg }}>
                <Button label="知道了" onPress={close} />
              </View>
            </>
          ) : (
            <>
              <Heading>要把 gugugagasplit 加到主畫面嗎？</Heading>
              <View style={{ marginTop: spacing.sm }}>
                <Body dim>加到主畫面之後就像一般 App 一樣，從桌面一點就開，不用再找這個連結。</Body>
              </View>
              <View style={{ marginTop: spacing.lg }}>
                <Row>
                  <View style={{ flex: 1 }}>
                    <Button label="不用了" variant="secondary" onPress={close} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Button label="好" onPress={() => setIosSteps(true)} />
                  </View>
                </Row>
              </View>
            </>
          )}
        </View>
      </View>
    </Modal>
  );
}

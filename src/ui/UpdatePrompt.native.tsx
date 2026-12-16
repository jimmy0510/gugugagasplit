import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Updates from 'expo-updates';
import { useEffect, useState } from 'react';
import { Linking, Modal, Platform, View } from 'react-native';

import { fetchLatestRelease, RELEASES_PAGE, type LatestRelease } from '@/data/latest-release';

import { installedReleaseFor, isNewerVersion } from './app-version';
import { Body, Button, Caption, Heading, Row } from './components';
import { megabytes } from './device-kind';
import { radius, spacing, useTheme } from './theme';

/**
 * Android：打開 App 時查一次 GitHub 上有沒有比手機上這個 APK 更新的版本，
 * 有的話問要不要更新；按「更新」就用瀏覽器直接下載新的 APK，下載完點開覆蓋安裝。
 *
 * 只比原生版本（APK 本身），不管 OTA。純 JS 的改動本來就會經由 OTA 自己換新，
 * 要重新下載 APK 的只有改到原生層的版本，而那種版本 app.json 的 version 一定會往上跳。
 *
 * 按「稍後」之後，同一個版本 24 小時內不再問；出了更新的版本就會馬上再問。
 * 開發版（__DEV__）不檢查，免得每次開都跳。
 */

const SKIP_KEY = 'gugugagasplit.update-skipped';
const SKIP_FOR_MS = 24 * 60 * 60 * 1000;

async function skippedRecently(tag: string): Promise<boolean> {
  try {
    const raw = await AsyncStorage.getItem(SKIP_KEY);
    if (!raw) return false;
    const saved = JSON.parse(raw) as { tag?: string; at?: number };
    return saved.tag === tag && typeof saved.at === 'number' && Date.now() - saved.at < SKIP_FOR_MS;
  } catch {
    return false;
  }
}

async function rememberSkipped(tag: string): Promise<void> {
  try {
    await AsyncStorage.setItem(SKIP_KEY, JSON.stringify({ tag, at: Date.now() }));
  } catch {
    // 寫不進去頂多下次開 App 再問一次
  }
}

export function UpdatePrompt() {
  const t = useTheme();
  const [release, setRelease] = useState<LatestRelease | null>(null);
  const installed = installedReleaseFor(Updates.runtimeVersion);

  useEffect(() => {
    if (Platform.OS !== 'android' || __DEV__) return;
    let cancelled = false;
    (async () => {
      const latest = await fetchLatestRelease();
      if (cancelled || !latest) return;
      if (!isNewerVersion(latest.tag, installed)) return;
      if (await skippedRecently(latest.tag)) return;
      if (!cancelled) setRelease(latest);
    })();
    return () => {
      cancelled = true;
    };
  }, [installed]);

  if (!release) return null;

  const later = () => {
    void rememberSkipped(release.tag);
    setRelease(null);
  };

  const update = () => {
    // 交給瀏覽器開 .apk 的網址，它會直接開始下載；這版剛好沒附 APK 就開 Releases 頁面
    void Linking.openURL(release.apkUrl ?? RELEASES_PAGE);
    setRelease(null);
  };

  return (
    <Modal visible transparent animationType="fade" onRequestClose={later}>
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
          <Heading>{`有新版 ${release.tag}，要更新嗎？`}</Heading>
          <View style={{ marginTop: spacing.sm }}>
            <Body dim>
              {`你現在用的是 ${installed ?? '舊版'}。按更新會用瀏覽器下載新的安裝檔${
                release.apkSize ? `（約 ${megabytes(release.apkSize)}）` : ''
              }，下載完點開它覆蓋安裝，帳目都會留著。`}
            </Body>
          </View>
          <View style={{ marginTop: spacing.sm }}>
            <Caption>手機可能會問是否允許安裝這個來源的 App，選允許才裝得起來。</Caption>
          </View>
          <View style={{ marginTop: spacing.lg }}>
            <Row>
              <View style={{ flex: 1 }}>
                <Button label="稍後" variant="secondary" onPress={later} />
              </View>
              <View style={{ flex: 1 }}>
                <Button label="更新" onPress={update} />
              </View>
            </Row>
          </View>
        </View>
      </View>
    </Modal>
  );
}

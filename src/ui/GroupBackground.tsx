import { Image } from 'expo-image';
import { Stack } from 'expo-router';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { StyleSheet, Text, View, useColorScheme } from 'react-native';

import { groupBackgroundUrl } from '@/data/group-backgrounds';
import {
  accentPalette,
  isHexColor,
  photoPalette,
  photoScrim,
  textColorOn,
  type Scheme,
} from './background-color';
import { radius, spacing, ThemeOverrideProvider, useBaseTheme, useTheme } from './theme';

/**
 * 群組背景。
 *
 * - <GroupTheme>：包住一整個群組畫面，讓整個版面換成背景的色系
 *   （顏色 → 底色、卡片、按鈕都染上那個顏色；照片 → 照片鋪滿整頁、卡片半透明）。
 * - <GroupBackground>：一塊寫著群組名稱的橫幅，設定頁拿它當預覽。
 *   沒設任何背景時顯示一塊中性底色，讓人知道這裡可以換。
 */

/** 換簽章網址。路徑變了就重換；失敗回傳 null，畫面退回底色 */
function useBackgroundUrl(path: string | null): string | null {
  const [url, setUrl] = useState<{ path: string; url: string | null } | null>(null);

  useEffect(() => {
    if (!path) return;
    let alive = true;
    void groupBackgroundUrl(path).then((signed) => {
      if (alive) setUrl({ path, url: signed });
    });
    return () => {
      alive = false;
    };
  }, [path]);

  // 換了路徑但新網址還沒回來時，不要繼續顯示舊圖
  return path && url?.path === path ? url.url : null;
}

export { BACKGROUND_PRESETS, normalizeHex } from './background-color';

type BackgroundFields = { backgroundColor: string | null; backgroundPath: string | null };

/**
 * 讓底下整個子樹改用群組背景的配色。group 還沒載入或沒設背景時就是原本的樣子。
 *
 * 原生標題列不在這個子樹裡（它屬於導覽器），所以也一併用 Stack.Screen 換色，
 * 不然標題列會是一條灰色橫在有顏色的畫面上面。
 */
export function GroupTheme({
  group,
  children,
}: {
  group: BackgroundFields | null | undefined;
  children: ReactNode;
}) {
  const base = useBaseTheme();
  const scheme: Scheme = useColorScheme() === 'dark' ? 'dark' : 'light';
  const color =
    group?.backgroundColor && isHexColor(group.backgroundColor) ? group.backgroundColor : null;
  const path = group?.backgroundPath ?? null;

  const override = useMemo(() => {
    if (path) {
      return {
        colors: photoPalette(base, scheme),
        backdrop: <PhotoBackdrop path={path} scrim={photoScrim(scheme)} />,
      };
    }
    if (color) return { colors: accentPalette(base, color, scheme), backdrop: null };
    return null;
  }, [base, scheme, color, path]);

  const t = override?.colors ?? base;

  return (
    <ThemeOverrideProvider value={override}>
      <Stack.Screen
        options={{
          headerStyle: { backgroundColor: t.bg },
          headerTintColor: t.text,
          contentStyle: { backgroundColor: t.bg },
        }}
      />
      {children}
    </ThemeOverrideProvider>
  );
}

/** 鋪滿整頁的背景照片。網址還沒換到之前只有紗，底下是一般底色，不會閃白 */
function PhotoBackdrop({ path, scrim }: { path: string; scrim: string }) {
  const url = useBackgroundUrl(path);
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      {url ? (
        <Image
          source={{ uri: url }}
          contentFit="cover"
          transition={200}
          style={StyleSheet.absoluteFill}
        />
      ) : null}
      <View style={[StyleSheet.absoluteFill, { backgroundColor: scrim }]} />
    </View>
  );
}

export function GroupBackground({
  name,
  backgroundColor,
  backgroundPath,
  height = 112,
}: {
  name: string;
  backgroundColor: string | null;
  backgroundPath: string | null;
  height?: number;
}) {
  const t = useTheme();
  const url = useBackgroundUrl(backgroundPath);

  const color = backgroundColor && isHexColor(backgroundColor) ? backgroundColor : null;
  // 有照片時一律白字加一層暗紗——照片的亮暗沒辦法事先知道
  const onPhoto = Boolean(backgroundPath);
  const textColor = onPhoto ? '#FFFFFF' : color ? textColorOn(color) : t.text;

  return (
    <View
      style={{
        height,
        borderRadius: radius.lg,
        overflow: 'hidden',
        // 照片載入前先墊一個中性色，不要閃白
        backgroundColor: onPhoto ? t.surfaceAlt : (color ?? t.surfaceAlt),
        justifyContent: 'flex-end',
      }}>
      {onPhoto && url ? (
        <Image
          source={{ uri: url }}
          contentFit="cover"
          transition={150}
          style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}
        />
      ) : null}
      {onPhoto ? (
        <View
          pointerEvents="none"
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            backgroundColor: 'rgba(0,0,0,0.28)',
          }}
        />
      ) : null}
      <Text
        numberOfLines={1}
        style={{
          color: textColor,
          fontSize: 22,
          fontWeight: '700',
          letterSpacing: -0.4,
          paddingHorizontal: spacing.lg,
          paddingBottom: spacing.md,
        }}>
        {name}
      </Text>
    </View>
  );
}

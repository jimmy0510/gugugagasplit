import { Image } from 'expo-image';
import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';

import { groupBackgroundUrl } from '@/data/group-backgrounds';
import { isHexColor, textColorOn } from './background-color';
import { radius, spacing, useTheme } from './theme';

/**
 * 群組背景：一塊寫著群組名稱的橫幅，底下是使用者選的顏色或照片。
 *
 * 設定頁的「群組名稱」區塊拿它當預覽，群組頁最上方則在有設背景時顯示它。
 * 沒設任何背景時，群組頁不顯示（維持原本的樣子），設定頁則顯示一塊中性底色，
 * 讓人知道這裡可以換。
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

export function hasGroupBackground(group: {
  backgroundColor: string | null;
  backgroundPath: string | null;
}): boolean {
  return Boolean(group.backgroundPath || group.backgroundColor);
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

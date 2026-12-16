/**
 * 群組背景色的純計算。不 import React Native，Jest 可以直接測。
 */

/** 預設可選的顏色。跟整個 App 一樣壓低彩度，深淺模式下都讀得清楚白字 */
export const BACKGROUND_PRESETS = [
  '#5E7A94',
  '#5A7D63',
  '#A85F52',
  '#8B8397',
  '#A38B7C',
  '#7C9AA3',
  '#B08D4A',
  '#3E3E46',
] as const;

const HEX = /^#[0-9A-Fa-f]{6}$/;

export const isHexColor = (value: string): boolean => HEX.test(value);

/** 使用者打的色碼。容許省略 # 與三碼簡寫，其他一律不收 */
export function normalizeHex(input: string): string | null {
  let value = input.trim();
  if (!value.startsWith('#')) value = `#${value}`;
  if (/^#[0-9A-Fa-f]{3}$/.test(value)) {
    value = `#${value[1]}${value[1]}${value[2]}${value[2]}${value[3]}${value[3]}`;
  }
  return HEX.test(value) ? value.toUpperCase() : null;
}

/** 底色夠亮就用深字，否則用白字（相對亮度，WCAG 的算法） */
export function textColorOn(hex: string): string {
  const channel = (i: number) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const luminance = 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
  return luminance > 0.45 ? '#1B1B1F' : '#FFFFFF';
}

/* ------------------------------------------------------------------------- */
/* 整頁配色：群組設了背景，整個版面（底色、卡片、按鈕、切換列）都跟著換色系 */
/* ------------------------------------------------------------------------- */

/** 跟 theme.ts 的 Palette 同形。這裡重宣告一次，免得純計算檔去 import React Native */
export interface PaletteLike {
  bg: string;
  surface: string;
  surfaceAlt: string;
  line: string;
  lineStrong: string;
  text: string;
  textDim: string;
  signal: string;
  signalText: string;
  signalSoft: string;
  positive: string;
  negative: string;
}

export type Scheme = 'light' | 'dark';

/** 把 to 以 amount（0–1）的比例混進 from。兩者都必須是 '#RRGGBB' */
export function mixHex(from: string, to: string, amount: number): string {
  const channel = (hex: string, i: number) => parseInt(hex.slice(i, i + 2), 16);
  const out = [1, 3, 5].map((i) => {
    const value = Math.round(channel(from, i) * (1 - amount) + channel(to, i) * amount);
    return value.toString(16).padStart(2, '0');
  });
  return `#${out.join('')}`.toUpperCase();
}

/**
 * 從一個顏色長出整套配色。
 *
 * 作法是把選的顏色「染」進原本的灰階：底色、卡片、分隔線各染一點，
 * 主按鈕直接用選的顏色。收付的綠與紅不動——那是在講錢，換掉會讓人看錯。
 * 深色模式染得比淺色多：深底上同樣的比例看起來淡很多。
 */
export function accentPalette(base: PaletteLike, accent: string, scheme: Scheme): PaletteLike {
  if (scheme === 'dark') {
    // 跟原本的深色主題一樣，主色壓暗一點，不要在暗處刺眼
    const signal = mixHex(accent, '#000000', 0.25);
    return {
      ...base,
      bg: mixHex(base.bg, accent, 0.16),
      surface: mixHex(base.surface, accent, 0.2),
      surfaceAlt: mixHex(base.surfaceAlt, accent, 0.26),
      line: mixHex(base.line, accent, 0.22),
      lineStrong: mixHex(base.lineStrong, accent, 0.28),
      textDim: mixHex(base.textDim, accent, 0.25),
      signal,
      signalText: textColorOn(signal),
      signalSoft: mixHex(base.bg, accent, 0.28),
    };
  }
  return {
    ...base,
    bg: mixHex(base.bg, accent, 0.2),
    surface: mixHex(base.surface, accent, 0.06),
    surfaceAlt: mixHex(base.surfaceAlt, accent, 0.22),
    line: mixHex(base.line, accent, 0.22),
    lineStrong: mixHex(base.lineStrong, accent, 0.28),
    textDim: mixHex(base.textDim, accent, 0.3),
    signal: accent,
    signalText: textColorOn(accent),
    signalSoft: mixHex('#FFFFFF', accent, 0.16),
  };
}

/**
 * 背景是照片時的配色：照片鋪滿整頁，上面蓋一層紗（photoScrim），
 * 卡片改成半透明，透出底下的照片。照片的顏色沒辦法事先知道，
 * 所以主色不換，只靠那層紗保證字讀得清楚。
 */
export function photoPalette(base: PaletteLike, scheme: Scheme): PaletteLike {
  return scheme === 'dark'
    ? {
        ...base,
        surface: 'rgba(27,27,30,0.82)',
        surfaceAlt: 'rgba(52,52,58,0.72)',
        line: 'rgba(255,255,255,0.12)',
      }
    : {
        ...base,
        surface: 'rgba(255,255,255,0.86)',
        surfaceAlt: 'rgba(220,220,226,0.78)',
        line: 'rgba(0,0,0,0.10)',
      };
}

/** 蓋在背景照片上的紗。卡片外的字（標題、日期）直接坐在照片上，靠它撐住對比 */
export function photoScrim(scheme: Scheme): string {
  return scheme === 'dark' ? 'rgba(15,15,17,0.58)' : 'rgba(242,242,245,0.72)';
}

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

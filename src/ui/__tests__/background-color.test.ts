import {
  accentPalette,
  BACKGROUND_PRESETS,
  isHexColor,
  mixHex,
  normalizeHex,
  photoPalette,
  textColorOn,
  type PaletteLike,
} from '../background-color';

/**
 * 群組背景色。資料庫的 check 只收 '#RRGGBB'，用戶端要先把人打的各種寫法
 * 整理成這個格式，整理不了的就擋下來，不要送到伺服器才失敗。
 */

describe('色碼整理', () => {
  it('標準六碼原樣收下並轉大寫', () => {
    expect(normalizeHex('#e8a87c')).toBe('#E8A87C');
  });

  it('省略 # 也收', () => {
    expect(normalizeHex('E8A87C')).toBe('#E8A87C');
  });

  it('三碼簡寫展開成六碼', () => {
    expect(normalizeHex('#fa0')).toBe('#FFAA00');
  });

  it('前後空白不算', () => {
    expect(normalizeHex('  #123456 ')).toBe('#123456');
  });

  it('不是十六進位或長度不對就拒收', () => {
    expect(normalizeHex('#12345')).toBeNull();
    expect(normalizeHex('#GGGGGG')).toBeNull();
    expect(normalizeHex('red')).toBeNull();
    expect(normalizeHex('')).toBeNull();
  });

  it('預設色票都是資料庫收得下的格式', () => {
    for (const color of BACKGROUND_PRESETS) expect(isHexColor(color)).toBe(true);
  });
});

describe('背景上的字色', () => {
  it('深色底用白字', () => {
    expect(textColorOn('#000000')).toBe('#FFFFFF');
    expect(textColorOn('#3E3E46')).toBe('#FFFFFF');
  });

  it('淺色底用深字', () => {
    expect(textColorOn('#FFFFFF')).toBe('#1B1B1F');
    expect(textColorOn('#F2E6A0')).toBe('#1B1B1F');
  });

  it('預設色票都配白字（它們刻意都挑偏深的）', () => {
    for (const color of BACKGROUND_PRESETS) expect(textColorOn(color)).toBe('#FFFFFF');
  });
});

/**
 * 整頁配色。群組設了背景色，整個版面都要換成那個色系，
 * 但收付的綠與紅不能跟著變——那是在講錢，換色會讓人看錯誰欠誰。
 */
describe('整頁配色', () => {
  const light: PaletteLike = {
    bg: '#F2F2F5',
    surface: '#FFFFFF',
    surfaceAlt: '#E8E8EC',
    line: '#E0E0E5',
    lineStrong: '#C6C6CB',
    text: '#1B1B1F',
    textDim: '#84848C',
    signal: '#5E7A94',
    signalText: '#FFFFFF',
    signalSoft: '#EAEFF4',
    positive: '#5A7D63',
    negative: '#A85F52',
  };
  const dark: PaletteLike = {
    ...light,
    bg: '#0F0F11',
    surface: '#1B1B1E',
    surfaceAlt: '#26262A',
    text: '#F0F0F2',
    positive: '#8FB398',
    negative: '#D08D7E',
  };

  it('mixHex 的兩端就是原本的兩個顏色', () => {
    expect(mixHex('#000000', '#FFFFFF', 0)).toBe('#000000');
    expect(mixHex('#000000', '#FFFFFF', 1)).toBe('#FFFFFF');
    expect(mixHex('#000000', '#FFFFFF', 0.5)).toBe('#808080');
  });

  it('淺色：主按鈕就是選的顏色，底色與卡片都染上一點', () => {
    const p = accentPalette(light, '#5A7D63', 'light');
    expect(p.signal).toBe('#5A7D63');
    expect(p.bg).not.toBe(light.bg);
    expect(p.surface).not.toBe(light.surface);
  });

  it('收付的綠與紅、主要文字都不跟著換', () => {
    for (const [base, scheme] of [
      [light, 'light'],
      [dark, 'dark'],
    ] as const) {
      const p = accentPalette(base, '#A85F52', scheme);
      expect(p.positive).toBe(base.positive);
      expect(p.negative).toBe(base.negative);
      expect(p.text).toBe(base.text);
    }
  });

  it('每個預設色在深淺兩種模式下都長得出合法色碼', () => {
    for (const preset of BACKGROUND_PRESETS) {
      for (const [base, scheme] of [
        [light, 'light'],
        [dark, 'dark'],
      ] as const) {
        const p = accentPalette(base, preset, scheme);
        for (const key of ['bg', 'surface', 'surfaceAlt', 'signal', 'signalSoft'] as const) {
          expect(isHexColor(p[key])).toBe(true);
        }
      }
    }
  });

  it('主按鈕的字色跟著按鈕底色的亮暗走', () => {
    expect(accentPalette(light, '#F5E6A8', 'light').signalText).toBe('#1B1B1F');
    expect(accentPalette(light, '#3E3E46', 'light').signalText).toBe('#FFFFFF');
  });

  it('照片背景：卡片半透明，字色與收付色不動', () => {
    const p = photoPalette(dark, 'dark');
    expect(p.surface).toMatch(/^rgba\(/);
    expect(p.text).toBe(dark.text);
    expect(p.positive).toBe(dark.positive);
  });
});

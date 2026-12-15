import { BACKGROUND_PRESETS, isHexColor, normalizeHex, textColorOn } from '../background-color';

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

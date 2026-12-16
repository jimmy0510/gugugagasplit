import qrcode from 'qrcode-generator';
import { useMemo } from 'react';
import { View } from 'react-native';

/**
 * QR Code。
 *
 * 用純 JS 的 qrcode-generator 算出黑白格，再用 View 畫出來——不用 react-native-svg，
 * 因為那是原生模組，加了就得重建 APK；這樣做 OTA 就推得出去，網頁版也同一份。
 *
 * 每一列把連續的黑格併成一個 View，一張邀請連結的 QR Code 約 33×33 格，
 * 畫出來是幾百個 View 而不是上千個。
 *
 * 顏色固定黑字白底、四周留 4 格白邊（QR 規格的靜區）：深色模式下若跟著反白，
 * 有些掃描器會讀不到。
 */
export function QrCode({ value, size = 200 }: { value: string; size?: number }) {
  const rows = useMemo(() => {
    const qr = qrcode(0, 'M');
    qr.addData(value);
    qr.make();
    const count = qr.getModuleCount();
    const result: { start: number; length: number }[][] = [];
    for (let r = 0; r < count; r += 1) {
      const runs: { start: number; length: number }[] = [];
      let c = 0;
      while (c < count) {
        if (!qr.isDark(r, c)) {
          c += 1;
          continue;
        }
        const start = c;
        while (c < count && qr.isDark(r, c)) c += 1;
        runs.push({ start, length: c - start });
      }
      result.push(runs);
    }
    return { count, runs: result };
  }, [value]);

  const QUIET = 4;
  const total = rows.count + QUIET * 2;
  // 取整數像素，避免格子之間出現細白縫
  const cell = Math.max(1, Math.floor(size / total));
  const side = cell * total;

  return (
    <View
      accessibilityRole="image"
      accessibilityLabel="邀請連結的 QR Code"
      style={{ width: side, height: side, backgroundColor: '#FFFFFF', padding: cell * QUIET }}>
      {rows.runs.map((runs, r) => (
        <View key={r} style={{ height: cell, width: cell * rows.count }}>
          {runs.map((run) => (
            <View
              key={run.start}
              style={{
                position: 'absolute',
                top: 0,
                left: run.start * cell,
                width: run.length * cell,
                height: cell,
                backgroundColor: '#000000',
              }}
            />
          ))}
        </View>
      ))}
    </View>
  );
}

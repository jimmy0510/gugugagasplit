import { canonicalJson } from './canonical';
import { sha256Hex } from './crypto';

/**
 * 群組安全碼：把群組裡所有「成員 ↔ 金鑰」的綁定雜湊成 60 位數字。
 *
 * 大家把手機放在一起比對這串數字，一樣就代表每個人看到的是同一組金鑰，
 * 伺服器沒有替誰偷塞一把假的。比對過後按「我核對過了」，
 * 那些金鑰在你的手機上就會從「未確認」變成「已確認」。
 * 只用數字（不做 QR 碼），念出來或並排看都方便。
 */
export function safetyCode(bindings: { memberId: string; key: string }[]): string {
  const pairs = bindings
    .map((b) => [b.memberId, b.key])
    .sort((a, b) => (a[0] + a[1] < b[0] + b[1] ? -1 : 1));
  const hex = sha256Hex(canonicalJson(pairs));
  const digits = BigInt(`0x${hex}`).toString().padStart(78, '0').slice(-60);
  return digits.match(/.{5}/g)!.join(' ');
}

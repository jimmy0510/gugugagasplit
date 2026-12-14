import { ed25519 } from '@noble/curves/ed25519';
import { sha256 } from '@noble/hashes/sha2';
import { bytesToHex, hexToBytes, utf8ToBytes } from '@noble/hashes/utils';

/**
 * 密碼學原語的薄包裝。全部是同步、純 JS（@noble），
 * Android（Hermes）、網頁、Node 測試跑的是同一份實作。
 *
 * 亂數不在這裡產生：私鑰的 32 個隨機位元組由呼叫端用 expo-crypto 給，
 * 避免依賴 Hermes 上未必存在的 crypto.getRandomValues。
 */

export function sha256Hex(text: string): string {
  return bytesToHex(sha256(utf8ToBytes(text)));
}

export function publicKeyHex(secretHex: string): string {
  return bytesToHex(ed25519.getPublicKey(hexToBytes(secretHex)));
}

export function signHex(secretHex: string, message: string): string {
  return bytesToHex(ed25519.sign(utf8ToBytes(message), hexToBytes(secretHex)));
}

export function verifyHex(sigHex: string, message: string, publicHex: string): boolean {
  try {
    return ed25519.verify(hexToBytes(sigHex), utf8ToBytes(message), hexToBytes(publicHex));
  } catch {
    return false;
  }
}

export const HEX64 = /^[0-9a-f]{64}$/;
export const HEX128 = /^[0-9a-f]{128}$/;

export { bytesToHex };

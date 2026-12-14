import { getRandomBytes } from 'expo-crypto';
import { File, Paths } from 'expo-file-system';

import { bytesToHex, HEX64, publicKeyHex, type Signer } from '../ledger';

/**
 * 這台手機的簽名金鑰（Ed25519）。
 *
 * 存在 App 的快取資料夾裡的一個檔案，原因有兩個：
 *   1. 不需要新的原生模組，這一版可以直接用 OTA 更新推送，不必重裝 APK。
 *      代價是只靠 Android 的 App 沙盒保護（別的 App 讀不到，但 root 過的手機讀得到）；
 *      對「有人從雲端改帳」這個威脅已經夠用。之後要換成 Android Keystore
 *      （expo-secure-store）時，下次重建 APK 再搬過去即可。
 *   2. Android 的自動備份不備份快取資料夾。私鑰要是跟著備份還原到另一支手機，
 *      兩支手機會用同一把鑰各寫各的，看起來就像有人在偽造紀錄。
 *
 * 系統空間不足時可能清掉快取：那只代表這台手機下次換一把新金鑰，
 * 舊簽名照樣有效，群組裡會看到「多了一把未確認的金鑰」。
 */

const FILE_NAME = 'ledger-device-key-v1';

export function loadDeviceKey(): Signer | null {
  try {
    const file = new File(Paths.cache, FILE_NAME);
    if (file.exists) {
      const secretHex = file.textSync().trim();
      if (HEX64.test(secretHex)) return { secretHex, publicHex: publicKeyHex(secretHex) };
    }
    const secretHex = bytesToHex(getRandomBytes(32));
    if (!file.exists) file.create();
    file.write(secretHex);
    return { secretHex, publicHex: publicKeyHex(secretHex) };
  } catch (err) {
    console.warn('無法載入簽名金鑰，這次啟動先不簽名', err);
    return null;
  }
}

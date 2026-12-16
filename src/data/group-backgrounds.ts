import * as ImageManipulator from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';

import { newId } from './ids';
import { supabase } from './supabase';

/**
 * 群組背景圖。
 *
 * 掛在群組上，成員都看得到、也都能換（跟改群組名稱同一套權限）。
 * 路徑是 {group_id}/{隨機 id}.jpg，每次上傳都換新檔名：groups.background_path
 * 一定會變，增量同步與 realtime 才會把新背景帶給其他人。舊檔案在換掉之後刪除。
 *
 * 長邊壓到 1920px / JPEG q0.75：背景只是襯底，不需要原始解析度，
 * Supabase 免費方案也只有 1GB。伺服器端上限 3MB 是最後防線。
 *
 * 上傳需要連線——跟產生邀請連結一樣，離線時直接告訴使用者，不排進佇列。
 */

const BUCKET = 'group-backgrounds';
const MAX_EDGE = 1920;
const QUALITY = 0.75;

/**
 * 挑圖時的裁切比例：直式，跟手機螢幕差不多。
 *
 * 照片是鋪滿整頁的背景（不是以前那條橫幅），裁成橫的再放大塞進直的螢幕，
 * 只剩中間一小塊、而且糊掉。讓使用者自己框出要露出的那一塊，不要我們從中間硬裁。
 */
export const BACKGROUND_ASPECT: [number, number] = [9, 16];

async function compress(uri: string, width: number, height: number): Promise<string> {
  try {
    // 只縮不放，而且是縮長邊：直式照片用寬度去縮會變成 1600×2844 這種大圖。
    // 量不到尺寸時不縮，只重新壓 JPEG
    let context = ImageManipulator.ImageManipulator.manipulate(uri);
    if (width > 0 && height > 0 && Math.max(width, height) > MAX_EDGE) {
      context = context.resize(width >= height ? { width: MAX_EDGE } : { height: MAX_EDGE });
    }
    const image = await context.renderAsync();
    const result = await image.saveAsync({
      compress: QUALITY,
      format: ImageManipulator.SaveFormat.JPEG,
    });
    return result.uri;
  } catch {
    // Web 上偶爾會失敗，退回原圖——伺服器端還有 3MB 上限擋著
    return uri;
  }
}

/**
 * 選一張圖並上傳。回傳 storage 路徑；使用者取消時回傳 null。
 *
 * 只負責檔案本身，把路徑寫進群組由呼叫端用 repository.updateGroup 做，
 * 這樣 Android 的本地資料與送出佇列走的是同一條路。
 */
export async function pickAndUploadGroupBackground(groupId: string): Promise<string | null> {
  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    allowsEditing: true,
    aspect: BACKGROUND_ASPECT,
    quality: 1,
  });
  if (result.canceled || result.assets.length === 0) return null;

  const asset = result.assets[0];
  const compressed = await compress(asset.uri, asset.width, asset.height);
  const path = `${groupId}/${newId()}.jpg`;

  // 頭像也是這樣讀：fetch 在兩個平台都吃得下 file:// 與 blob: 網址
  const body = await (await fetch(compressed)).arrayBuffer();

  const { error } = await supabase.storage.from(BUCKET).upload(path, body, {
    contentType: 'image/jpeg',
    upsert: false,
  });
  if (error) throw new Error(`上傳背景圖失敗：${error.message}`);

  return path;
}

/**
 * 刪掉不再使用的背景圖。盡力而為：刪不掉只是留下一個孤兒檔案，
 * 不該讓「換背景」這件事看起來失敗，所以吞掉錯誤。
 */
export async function removeGroupBackgroundFile(path: string | null): Promise<void> {
  if (!path) return;
  try {
    await supabase.storage.from(BUCKET).remove([path]);
  } catch {
    // 忽略
  }
}

/** 換取可顯示的簽章網址。bucket 是私有的；失敗回傳 null，畫面退回背景色 */
export async function groupBackgroundUrl(
  path: string,
  expiresInSeconds = 3600,
): Promise<string | null> {
  const { data, error } = await supabase.storage
    .from(BUCKET)
    .createSignedUrl(path, expiresInSeconds);
  if (error || !data?.signedUrl) return null;
  return data.signedUrl;
}

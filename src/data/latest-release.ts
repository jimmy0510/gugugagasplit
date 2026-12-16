/**
 * GitHub Releases 上最新的那一版：標籤、APK 下載網址、檔案大小。
 *
 * 網頁版的邀請頁（問要不要裝 App）和 Android 的更新檢查都用這一份。
 * GitHub API 對未登入的請求有每小時次數上限，碰到了或沒網路就回 null，
 * 呼叫端自己決定要不要退回 Releases 頁面。
 */

const RELEASES_API = 'https://api.github.com/repos/jimmy0510/gugugagasplit/releases/latest';
export const RELEASES_PAGE = 'https://github.com/jimmy0510/gugugagasplit/releases/latest';

export interface LatestRelease {
  /** 例如 "v1.7.0" */
  tag: string;
  /** .apk 檔的直接下載網址；這版沒附 APK 時是 null */
  apkUrl: string | null;
  apkSize: number | null;
}

export async function fetchLatestRelease(): Promise<LatestRelease | null> {
  try {
    const response = await fetch(RELEASES_API, { headers: { Accept: 'application/vnd.github+json' } });
    if (!response.ok) return null;
    const release = (await response.json()) as {
      tag_name?: string;
      assets?: { name: string; browser_download_url: string; size: number }[];
    };
    if (!release.tag_name) return null;
    const apk = release.assets?.find((asset) => asset.name.toLowerCase().endsWith('.apk'));
    return {
      tag: release.tag_name,
      apkUrl: apk?.browser_download_url ?? null,
      apkSize: apk?.size ?? null,
    };
  } catch {
    return null;
  }
}

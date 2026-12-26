import type { HostPlatform } from './platform';

export const GITHUB_LATEST_RELEASE_URL =
  'https://api.github.com/repos/Varited/Courier/releases/latest';
export const ALLOWED_DOWNLOAD_PREFIX =
  'https://github.com/Varited/Courier/releases/download/';

export interface UpdateInfo {
  version: string;
  tag: string;
  assetName: string;
  downloadUrl: string;
  size: number;
  sha256: string | null;
  releaseUrl: string;
  notes: string;
}

export interface UpdateProgress {
  downloaded: number;
  total: number;
}

export interface GitHubReleaseAsset {
  name: string;
  browser_download_url: string;
  size: number;
  digest?: string | null;
}

export interface GitHubReleaseResponse {
  tag_name: string;
  html_url: string;
  body?: string | null;
  assets: GitHubReleaseAsset[];
}

export type UpdateStatus =
  | 'idle'
  | 'checking'
  | 'up-to-date'
  | 'available'
  | 'downloading'
  | 'installing'
  | 'error';

interface ParsedVersion {
  major: number;
  minor: number;
  patch: number;
  pre: Array<number | string>;
}

function parseSemVer(raw: string): ParsedVersion | null {
  const trimmed = raw.trim().replace(/^[vV]/, '');
  const withoutBuild = trimmed.split('+')[0];
  const dashIdx = withoutBuild.indexOf('-');
  const core = dashIdx === -1 ? withoutBuild : withoutBuild.slice(0, dashIdx);
  const preRaw = dashIdx === -1 ? null : withoutBuild.slice(dashIdx + 1);

  const parts = core.split('.');
  if (parts.length !== 3) return null;
  const nums = parts.map((p) => (/^\d+$/.test(p) ? Number(p) : Number.NaN));
  if (nums.some((n) => !Number.isFinite(n))) return null;

  let pre: Array<number | string> = [];
  if (preRaw !== null) {
    if (!preRaw) return null;
    pre = preRaw.split('.').map((part) => (/^\d+$/.test(part) ? Number(part) : part));
  }

  return { major: nums[0], minor: nums[1], patch: nums[2], pre };
}

/** Returns <0 if a < b, 0 if equal, >0 if a > b. */
export function compareVersions(a: string, b: string): number {
  const va = parseSemVer(a);
  const vb = parseSemVer(b);
  if (!va || !vb) return 0;

  if (va.major !== vb.major) return va.major - vb.major;
  if (va.minor !== vb.minor) return va.minor - vb.minor;
  if (va.patch !== vb.patch) return va.patch - vb.patch;

  if (va.pre.length === 0 && vb.pre.length === 0) return 0;
  if (va.pre.length === 0) return 1;
  if (vb.pre.length === 0) return -1;

  const len = Math.max(va.pre.length, vb.pre.length);
  for (let i = 0; i < len; i += 1) {
    const x = va.pre[i];
    const y = vb.pre[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    if (x === y) continue;
    if (typeof x === 'number' && typeof y === 'number') return x - y;
    if (typeof x === 'number') return -1;
    if (typeof y === 'number') return 1;
    return x < y ? -1 : 1;
  }
  return 0;
}

export function normalizeSha256(digest?: string | null): string | null {
  if (!digest) return null;
  const hex = digest.trim().replace(/^sha256:/i, '').trim().toLowerCase();
  return /^[0-9a-f]{64}$/.test(hex) ? hex : null;
}

export function pickPlatformAsset(
  assets: GitHubReleaseAsset[],
  platform: HostPlatform,
): GitHubReleaseAsset | null {
  const lower = (a: GitHubReleaseAsset) => a.name.toLowerCase();
  if (platform === 'windows') {
    return (
      assets.find((a) => lower(a).endsWith('-setup.exe') || lower(a).endsWith('setup.exe')) ??
      assets.find((a) => lower(a).endsWith('.msi')) ??
      null
    );
  }
  if (platform === 'macos') {
    return (
      assets.find((a) => lower(a).includes('universal') && lower(a).endsWith('.dmg')) ??
      assets.find((a) => lower(a).endsWith('.dmg')) ??
      null
    );
  }
  if (platform === 'linux') {
    return (
      assets.find((a) => lower(a).endsWith('.appimage')) ??
      assets.find((a) => lower(a).endsWith('.deb')) ??
      null
    );
  }
  if (platform === 'android') {
    return (
      assets.find((a) => lower(a).includes('universal') && lower(a).endsWith('.apk')) ??
      assets.find((a) => lower(a).endsWith('.apk')) ??
      null
    );
  }
  return assets[0] ?? null;
}

export function parseGitHubRelease(
  release: GitHubReleaseResponse,
  currentVersion: string,
  platform: HostPlatform,
): UpdateInfo | null {
  if (!release?.tag_name || compareVersions(currentVersion, release.tag_name) >= 0) {
    return null;
  }
  const asset = pickPlatformAsset(release.assets ?? [], platform);
  if (!asset || !asset.browser_download_url.startsWith(ALLOWED_DOWNLOAD_PREFIX)) {
    return null;
  }
  return {
    version: release.tag_name.trim().replace(/^[vV]/, ''),
    tag: release.tag_name,
    assetName: asset.name,
    downloadUrl: asset.browser_download_url,
    size: asset.size,
    sha256: normalizeSha256(asset.digest),
    releaseUrl: release.html_url,
    notes: release.body ?? '',
  };
}

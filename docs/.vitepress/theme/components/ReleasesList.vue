<script setup lang="ts">
import { ref, computed, onMounted } from 'vue';

interface ReleaseAsset {
  id: number;
  name: string;
  size: number;
  browser_download_url: string;
}

interface GitHubRelease {
  id: number;
  name: string;
  tag_name: string;
  prerelease: boolean;
  published_at: string;
  created_at: string;
  html_url: string;
  body?: string;
  assets: ReleaseAsset[];
}

type OsKind = 'windows' | 'macos' | 'linux' | 'android' | 'other';

const API_URL = 'https://api.github.com/repos/Varited/Courier/releases?per_page=10';

const loading = ref(true);
const error = ref<string | null>(null);
const releases = ref<GitHubRelease[]>([]);
const expandedIds = ref<Record<number, boolean>>({});

const latest = computed(() => releases.value[0] ?? null);
const visitorOs = ref<OsKind>('other');

/** The installer most people on this system want, or null if we cannot tell. */
const suggested = computed(() => {
  const wanted: Partial<Record<OsKind, string>> = {
    windows: '.exe',
    macos: '.dmg',
    linux: '.appimage',
    android: '.apk',
  };
  const ext = wanted[visitorOs.value];
  return (ext && latest.value?.assets.find((a) => a.name.toLowerCase().endsWith(ext))) || null;
});

function detectVisitorOs(): OsKind {
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod/.test(ua)) return 'other';
  if (/Android/.test(ua)) return 'android';
  if (/Windows/.test(ua)) return 'windows';
  if (/Mac/.test(ua)) return 'macos';
  if (/Linux/.test(ua)) return 'linux';
  return 'other';
}
const previous = computed(() => releases.value.slice(1));

function toggleExpand(id: number) {
  expandedIds.value[id] = !expandedIds.value[id];
}

function formatDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  }).format(date);
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  const units = ['B', 'KB', 'MB', 'GB'];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / 1024 ** index;
  return `${value.toFixed(index === 0 || value >= 10 ? 0 : 1)} ${units[index]}`;
}

function detectOs(name: string): OsKind {
  const lower = name.toLowerCase();
  if (lower.endsWith('.msi') || lower.endsWith('.exe')) return 'windows';
  if (lower.endsWith('.dmg') || lower.endsWith('.app.tar.gz')) return 'macos';
  if (lower.endsWith('.deb') || lower.endsWith('.appimage') || lower.endsWith('.rpm')) return 'linux';
  if (lower.endsWith('.apk')) return 'android';
  return 'other';
}

function assetLabel(name: string): { title: string; ext: string } {
  const lower = name.toLowerCase();
  if (lower.endsWith('.msi')) return { title: 'Windows', ext: '.msi' };
  if (lower.endsWith('.exe')) return { title: 'Windows', ext: '.exe' };
  if (lower.endsWith('.dmg')) return { title: 'macOS', ext: '.dmg' };
  if (lower.endsWith('.app.tar.gz')) return { title: 'macOS', ext: '.tar.gz' };
  if (lower.endsWith('.deb')) return { title: 'Linux', ext: '.deb' };
  if (lower.endsWith('.appimage')) return { title: 'Linux', ext: '.AppImage' };
  if (lower.endsWith('.apk')) return { title: 'Android', ext: '.apk' };
  if (lower.endsWith('.zip')) return { title: 'Archive', ext: '.zip' };
  return { title: name, ext: '' };
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function inlineMd(text: string): string {
  return escapeHtml(text)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\*([^*]+)\*/g, '<em>$1</em>')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')
    .replace(/(^|\s)(https?:\/\/[^\s<]+)/g, '$1<a href="$2" target="_blank" rel="noopener noreferrer">$2</a>');
}

function renderMarkdown(body?: string): string {
  if (!body) return '';
  const lines = body.split(/\r?\n/);
  const out: string[] = [];
  let inList = false;

  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith('<!--')) {
      if (inList) {
        out.push('</ul>');
        inList = false;
      }
      continue;
    }

    const heading = line.match(/^(#{1,4})\s+(.*)$/);
    if (heading) {
      if (inList) {
        out.push('</ul>');
        inList = false;
      }
      const level = Math.min(heading[1].length + 2, 6);
      out.push(`<h${level}>${inlineMd(heading[2])}</h${level}>`);
      continue;
    }

    const bullet = line.match(/^[-*]\s+(.*)$/);
    if (bullet) {
      if (!inList) {
        out.push('<ul>');
        inList = true;
      }
      out.push(`<li>${inlineMd(bullet[1])}</li>`);
      continue;
    }

    if (inList) {
      out.push('</ul>');
      inList = false;
    }
    out.push(`<p>${inlineMd(line)}</p>`);
  }

  if (inList) out.push('</ul>');
  return out.join('');
}

onMounted(async () => {
  visitorOs.value = detectVisitorOs();
  try {
    const res = await fetch(API_URL, {
      headers: { Accept: 'application/vnd.github+json' },
    });
    if (!res.ok) throw new Error(`GitHub returned ${res.status}`);
    const data = await res.json();
    releases.value = Array.isArray(data) ? data.filter((r: any) => !r.draft) : [];
  } catch {
    error.value = 'Could not load releases from GitHub right now.';
  } finally {
    loading.value = false;
  }
});
</script>

<template>
  <div class="releases-wrap">
    <div v-if="loading" class="status-msg">Loading releases…</div>
    <div v-else-if="error" class="status-msg">
      <p>{{ error }}</p>
      <a class="gh-notes-link plain" href="https://github.com/Varited/Courier/releases" target="_blank" rel="noopener">
        <span>View on GitHub Releases</span>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M7 7h10v10" />
          <path d="M7 17 17 7" />
        </svg>
      </a>
    </div>
    <div v-else-if="!latest" class="status-msg">
      No published releases yet.
      <a href="https://github.com/Varited/Courier/releases" target="_blank" rel="noopener">View on GitHub</a>.
    </div>

    <template v-else>
      <!-- Latest Release Spotlight -->
      <section class="latest-section">
        <div class="release-header">
          <div class="release-meta-col">
            <span class="version-pill">{{ latest.tag_name }}</span>
            <span class="release-date">{{ formatDate(latest.published_at || latest.created_at) }}</span>
            <span v-if="latest.prerelease" class="pre-badge">Pre-release</span>
          </div>
          <div class="release-body-col">
            <div class="latest-title-row">
              <h2 class="release-title">{{ latest.name || latest.tag_name }}</h2>
              <a class="gh-notes-link plain" :href="latest.html_url" target="_blank" rel="noopener">
                <span>GitHub</span>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M7 7h10v10" />
                  <path d="M7 17 17 7" />
                </svg>
              </a>
            </div>

            <p v-if="suggested" class="suggested">
              <a class="c-btn" :href="suggested.browser_download_url">Download for {{ assetLabel(suggested.name).title }}</a>
              <span>{{ assetLabel(suggested.name).ext }}, {{ formatBytes(suggested.size) }}</span>
            </p>

            <ul v-if="latest.assets?.length" class="asset-grid">
              <li v-for="asset in latest.assets" :key="asset.id">
                <a class="asset-btn plain" :href="asset.browser_download_url" rel="noopener">
                  <span class="os-icon" aria-hidden="true">
                    <svg v-if="detectOs(asset.name) === 'windows'" width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
                      <path d="M3 5.5L10.5 4.4V11.5H3V5.5ZM11.5 4.25L21 2.9V11.5H11.5V4.25ZM3 12.5H10.5V19.6L3 18.5V12.5ZM11.5 12.5H21V21.1L11.5 19.75V12.5Z" />
                    </svg>
                    <svg v-else-if="detectOs(asset.name) === 'macos'" width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
                      <path d="M16.365 1.43c0 1.14-.493 2.27-1.177 3.08-.744.9-1.99 1.57-2.987 1.57-.12 0-.23-.02-.3-.03-.01-.06-.04-.22-.04-.39 0-1.15.572-2.27 1.206-2.98.804-.94 2.142-1.64 3.248-1.68.03.13.05.28.05.43zm4.565 15.71c-.03.07-.463 1.58-1.518 3.12-.945 1.34-1.94 2.71-3.43 2.71-1.517 0-1.9-.88-3.63-.88-1.698 0-2.302.91-3.67.91-1.377 0-2.332-1.26-3.428-2.8-1.287-1.82-2.323-4.63-2.323-7.28 0-4.28 2.797-6.55 5.552-6.55 1.448 0 2.675.95 3.6.95.865 0 2.222-1.01 3.902-1.01.613 0 2.886.06 4.374 2.19-.13.09-2.383 1.37-2.383 4.19 0 3.26 2.854 4.42 2.955 4.45z" />
                    </svg>
                    <svg v-else-if="detectOs(asset.name) === 'linux'" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                      <polyline points="4 17 10 11 4 5" />
                      <line x1="12" x2="20" y1="19" y2="19" />
                    </svg>
                    <svg v-else-if="detectOs(asset.name) === 'android'" width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
                      <path d="M17.523 15.3414c-.5511 0-.9993-.4486-.9993-.9997s.4483-.9993.9993-.9993c.5511 0 .9993.4483.9993.9993.0001.5511-.4482.9997-.9993.9997m-11.046 0c-.5511 0-.9993-.4486-.9993-.9997s.4482-.9993.9993-.9993c.5511 0 .9993.4483.9993.9993 0 .5511-.4483.9997-.9993.9997m11.4045-6.02l1.9973-3.4592a.416.416 0 00-.1521-.5676.416.416 0 00-.5676.1521l-2.0223 3.503C15.5902 8.2439 13.8533 7.8508 12 7.8508s-3.5902.3931-5.1367 1.0989L4.841 5.4467a.4161.4161 0 00-.5677-.1521.4157.4157 0 00-.1521.5676l1.9973 3.4592C2.6889 11.1867.3432 14.6589 0 18.761h24c-.3435-4.1021-2.6892-7.5743-6.1185-9.4396" />
                    </svg>
                    <svg v-else width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                      <polyline points="7 10 12 15 17 10" />
                      <line x1="12" x2="12" y1="15" y2="3" />
                    </svg>
                  </span>
                  <span class="asset-info">
                    <span class="asset-name">{{ assetLabel(asset.name).title }}</span>
                    <span class="asset-sub">
                      <span v-if="assetLabel(asset.name).ext" class="asset-ext">{{ assetLabel(asset.name).ext }}</span>
                      <span v-if="formatBytes(asset.size)" class="asset-size">{{ formatBytes(asset.size) }}</span>
                    </span>
                  </span>
                </a>
              </li>
            </ul>

            <div v-if="latest.body" class="release-notes" v-html="renderMarkdown(latest.body)"></div>
          </div>
        </div>
      </section>

      <!-- Previous Releases -->
      <section v-if="previous.length" class="previous-section">
        <h3 class="prev-heading">Previous releases</h3>
        <div class="prev-list">
          <div v-for="rel in previous" :key="rel.id" class="prev-row">
            <button type="button" class="prev-summary" :aria-expanded="!!expandedIds[rel.id]" @click="toggleExpand(rel.id)">
              <div class="prev-left">
                <span class="version-pill muted">{{ rel.tag_name }}</span>
                <span class="prev-name">{{ rel.name || rel.tag_name }}</span>
              </div>
              <div class="prev-right">
                <span class="release-date">{{ formatDate(rel.published_at || rel.created_at) }}</span>
                <svg class="chevron" :class="{ open: expandedIds[rel.id] }" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="m6 9 6 6 6-6" />
                </svg>
              </div>
            </button>
            <div v-if="expandedIds[rel.id]" class="prev-details">
              <ul v-if="rel.assets?.length" class="asset-grid compact">
                <li v-for="asset in rel.assets" :key="asset.id">
                  <a class="asset-btn plain" :href="asset.browser_download_url" rel="noopener">
                    <span class="asset-info">
                      <span class="asset-name">{{ assetLabel(asset.name).title }}</span>
                      <span class="asset-sub">
                        <span v-if="assetLabel(asset.name).ext" class="asset-ext">{{ assetLabel(asset.name).ext }}</span>
                        <span v-if="formatBytes(asset.size)" class="asset-size">{{ formatBytes(asset.size) }}</span>
                      </span>
                    </span>
                  </a>
                </li>
              </ul>
              <a class="gh-notes-link plain" :href="rel.html_url" target="_blank" rel="noopener">
                <span>View release notes on GitHub</span>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M7 7h10v10" />
                  <path d="M7 17 17 7" />
                </svg>
              </a>
            </div>
          </div>
        </div>
      </section>
    </template>
  </div>
</template>

<style scoped>
.releases-wrap { margin-top: 24px; }
.status-msg { padding: 32px; border-radius: var(--r-tile); background: var(--c-tile); }
.latest-section { padding: clamp(24px, 4vw, 44px); border-radius: var(--r-tile); background: var(--c-tile); }
.release-meta-col { display: flex; align-items: center; gap: 12px; margin-bottom: 6px; }
.version-pill { display: none; }
.release-date { color: var(--c-ink-2); font-size: 15px; }
.pre-badge { padding: 2px 10px; border-radius: 99px; background: var(--vp-custom-block-warning-bg); color: var(--c-warn); font-size: 13px; }
.latest-title-row { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; }
.release-title { margin: 0 !important; font-size: clamp(34px, 5vw, 52px) !important; letter-spacing: -0.03em !important; }
.gh-notes-link { display: inline-flex; align-items: center; gap: 4px; min-height: 44px; color: var(--c-blue); font-size: 15px; white-space: nowrap; text-decoration: none !important; }
.gh-notes-link:hover span { text-decoration: underline; text-underline-offset: 3px; }
.suggested { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 16px; margin: 22px 0 0 !important; }
.suggested a { color: #fff !important; text-decoration: none !important; }
.suggested span { color: var(--c-ink-2); font-size: 15px; }
.asset-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 10px; margin: 26px 0 0 !important; padding: 0 !important; list-style: none !important; }
.asset-grid > li { margin: 0 !important; }
.asset-btn { display: flex; align-items: center; gap: 12px; min-height: 64px; padding: 12px 16px; border-radius: var(--r-card); background: var(--c-raised); color: var(--c-ink) !important; text-decoration: none !important; transition: box-shadow 0.2s; }
.asset-btn:hover { box-shadow: 0 0 0 2px var(--c-action); }
.os-icon { flex: none; display: grid; }
.asset-name, .asset-sub { display: block; line-height: 1.35; }
.asset-name { font-size: 15px; font-weight: 600; }
.asset-sub { color: var(--c-ink-2); font-size: 13px; }
.asset-ext { margin-right: 8px; }
.release-notes { margin-top: 32px; padding-top: 20px; border-top: 1px solid var(--c-line); overflow-wrap: anywhere; }
.release-notes :deep(:is(h3, h4, h5, h6)) { margin: 18px 0 6px; font-size: 17px; font-weight: 600; }
.release-notes :deep(:is(p, li)) { font-size: 15px; }
.previous-section { margin-top: 56px; }
.prev-heading { margin: 0 0 8px !important; font-size: 24px !important; }
.prev-row { border-top: 1px solid var(--c-line); }
.prev-summary { display: flex; align-items: center; justify-content: space-between; width: 100%; min-height: 58px; color: var(--c-ink); font-size: 17px; text-align: left; }
.prev-left, .prev-right { display: flex; align-items: center; gap: 12px; }
.prev-name { font-weight: 500; }
.chevron { color: var(--c-ink-2); transition: transform 0.3s var(--ease); }
.chevron.open { transform: rotate(180deg); }
.prev-details { padding-bottom: 20px; }
.compact { margin: 4px 0 12px !important; }
.compact .asset-btn { background: var(--c-tile); }
</style>

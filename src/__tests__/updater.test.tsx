import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { skipWelcome } from '../test-setup';
import App from '../App';
import { TOKEN_STORAGE_KEY, USER_STORAGE_KEY } from '../lib/api';
import { loadPreferences, PREFS_STORAGE_KEY, savePreferences } from '../lib/prefs';
import {
  compareVersions,
  parseGitHubRelease,
  pickPlatformAsset,
  type GitHubReleaseResponse,
} from '../lib/updater';

vi.mock('../lib/transfer/live', () => ({ createLiveTransferController: () => null }));

const sampleRelease: GitHubReleaseResponse = {
  tag_name: 'v0.2.1',
  html_url: 'https://github.com/Varited/Courier/releases/tag/v0.2.1',
  body: 'Bug fixes and polish.',
  assets: [
    {
      name: 'Courier_0.2.1_x64-setup.exe',
      browser_download_url: 'https://github.com/Varited/Courier/releases/download/v0.2.1/Courier_0.2.1_x64-setup.exe',
      size: 2911699,
      digest: 'sha256:bdecdaac4ca47a9747d8aa5eacbe956d374345b217a7f56e6b2d1f2a6b1bd34b',
    },
    {
      name: 'Courier_0.2.1_x64_en-US.msi',
      browser_download_url: 'https://github.com/Varited/Courier/releases/download/v0.2.1/Courier_0.2.1_x64_en-US.msi',
      size: 4157440,
      digest: 'sha256:aa523ace6d5c457815ea70dbbbd4304012f4c27080b0e7266e401e2f46afcd26',
    },
    {
      name: 'Courier_0.2.1_universal.dmg',
      browser_download_url: 'https://github.com/Varited/Courier/releases/download/v0.2.1/Courier_0.2.1_universal.dmg',
      size: 9322428,
      digest: 'sha256:ef0fd388564e70d89e69ff22c4eb1b32b3bdb41ea1a1cadf55c01ed8007b6bf5',
    },
    {
      name: 'Courier_0.2.1_amd64.AppImage',
      browser_download_url: 'https://github.com/Varited/Courier/releases/download/v0.2.1/Courier_0.2.1_amd64.AppImage',
      size: 89340408,
      digest: 'sha256:8ea306411487b0b095f164beb69cd9433b0fc895dc0b2f4024316164e4f000c7',
    },
    {
      name: 'Courier_0.2.1_amd64.deb',
      browser_download_url: 'https://github.com/Varited/Courier/releases/download/v0.2.1/Courier_0.2.1_amd64.deb',
      size: 6034246,
      digest: 'sha256:413a408cf5c2fdbf9bb6277f85f912d1a5ad0aa54f41eb51c2cc69eddf45c2ed',
    },
  ],
};

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
  } as unknown as Response;
}

describe('updater version comparison and asset selection', () => {
  it('compares SemVer tags accurately', () => {
    expect(compareVersions('0.1.0', '0.2.1')).toBeLessThan(0);
    expect(compareVersions('v0.2.1', '0.2.1')).toBe(0);
    expect(compareVersions('0.10.0', '0.2.9')).toBeGreaterThan(0);
    expect(compareVersions('1.0.0-alpha.1', '1.0.0')).toBeLessThan(0);
    expect(compareVersions('1.0.0-alpha.2', '1.0.0-alpha.10')).toBeLessThan(0);
  });

  it('picks the preferred installer per platform', () => {
    expect(pickPlatformAsset(sampleRelease.assets, 'windows')?.name).toBe('Courier_0.2.1_x64-setup.exe');
    expect(pickPlatformAsset(sampleRelease.assets, 'macos')?.name).toBe('Courier_0.2.1_universal.dmg');
    expect(pickPlatformAsset(sampleRelease.assets, 'linux')?.name).toBe('Courier_0.2.1_amd64.AppImage');
    expect(
      pickPlatformAsset(
        [
          ...sampleRelease.assets,
          {
            name: 'Courier_0.2.1_universal.apk',
            browser_download_url: 'https://github.com/Varited/Courier/releases/download/v0.2.1/Courier_0.2.1_universal.apk',
            size: 12000000,
            digest: null,
          },
        ],
        'android',
      )?.name,
    ).toBe('Courier_0.2.1_universal.apk');
  });

  it('parses a newer release and strips the sha256 prefix', () => {
    const info = parseGitHubRelease(sampleRelease, '0.1.0', 'windows');
    expect(info).toEqual({
      version: '0.2.1',
      tag: 'v0.2.1',
      assetName: 'Courier_0.2.1_x64-setup.exe',
      downloadUrl: 'https://github.com/Varited/Courier/releases/download/v0.2.1/Courier_0.2.1_x64-setup.exe',
      size: 2911699,
      sha256: 'bdecdaac4ca47a9747d8aa5eacbe956d374345b217a7f56e6b2d1f2a6b1bd34b',
      releaseUrl: 'https://github.com/Varited/Courier/releases/tag/v0.2.1',
      notes: 'Bug fixes and polish.',
    });
  });

  it('returns null when already on the latest version', () => {
    expect(parseGitHubRelease(sampleRelease, '0.2.1', 'windows')).toBeNull();
    expect(parseGitHubRelease(sampleRelease, '0.3.0', 'windows')).toBeNull();
  });
});

describe('auto-update preference', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('defaults autoUpdate to true and persists false across reloads', () => {
    expect(loadPreferences().autoUpdate).toBe(true);
    savePreferences({ ...loadPreferences(), autoUpdate: false });
    expect(JSON.parse(localStorage.getItem(PREFS_STORAGE_KEY) ?? '{}').autoUpdate).toBe(false);
    expect(loadPreferences().autoUpdate).toBe(false);
  });
});

describe('update button in header and Settings auto-update toggle', () => {
  beforeEach(() => {
    localStorage.clear();
    skipWelcome();
    localStorage.setItem(TOKEN_STORAGE_KEY, 'tok');
    localStorage.setItem(USER_STORAGE_KEY, JSON.stringify({ id: 'u', email: 's@example.com', username: 'shaurya' }));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('places the update button directly before @username and Sign out in the header bar', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ connections: [], incoming: [], outgoing: [] })));
    render(<App />);

    const updateBtn = screen.getByRole('button', { name: /check for updates/i });
    const username = screen.getByText('@shaurya');
    const signOut = screen.getByRole('button', { name: /^sign out$/i });

    expect(updateBtn.closest('header')).toBe(username.closest('header'));
    expect(updateBtn.compareDocumentPosition(username) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(username.compareDocumentPosition(signOut) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('checks for updates on click and turns into Update v0.2.1 when a newer release exists', async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) => {
        if (String(url).includes('api.github.com/repos/Varited/Courier/releases/latest')) {
          return Promise.resolve(jsonResponse(sampleRelease));
        }
        return Promise.resolve(jsonResponse({ connections: [], incoming: [], outgoing: [] }));
      }),
    );

    render(<App />);
    await user.click(screen.getByRole('button', { name: /check for updates/i }));

    await waitFor(() =>
      expect(screen.getByRole('button', { name: /install update v0\.2\.1/i })).toBeInTheDocument(),
    );
    expect(screen.getByRole('button', { name: /install update v0\.2\.1/i })).toHaveTextContent('Update v0.2.1');
  });

  it('shows Up to date when running the latest version', async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) => {
        if (String(url).includes('api.github.com/repos/Varited/Courier/releases/latest')) {
          return Promise.resolve(jsonResponse({ ...sampleRelease, tag_name: 'v0.1.0' }));
        }
        return Promise.resolve(jsonResponse({ connections: [], incoming: [], outgoing: [] }));
      }),
    );

    render(<App />);
    await user.click(screen.getByRole('button', { name: /check for updates/i }));

    await waitFor(() => expect(screen.getByText('Up to date')).toBeInTheDocument());
  });

  it('renders and persists the Auto-update toggle inside Settings', async () => {
    const user = userEvent.setup();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ connections: [], incoming: [], outgoing: [] })));
    render(<App />);

    await user.click(screen.getByRole('button', { name: 'Settings' }));
    const toggle = screen.getByRole('switch', { name: 'Auto-update' });
    expect(toggle).toHaveAttribute('aria-checked', 'true');

    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-checked', 'false');
    expect(loadPreferences().autoUpdate).toBe(false);
  });
});

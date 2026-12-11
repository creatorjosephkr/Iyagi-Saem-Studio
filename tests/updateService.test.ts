import { describe, expect, it, vi } from 'vitest';
import {
  GITHUB_LATEST_RELEASE_PAGE,
  checkForGitHubUpdate,
  compareVersions,
  isNewerVersion,
  normalizeVersion,
} from '../src/main/services/updateService';

function mockFetch(status: number, body: unknown): typeof fetch {
  return vi.fn(async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
}

describe('updateService version utils', () => {
  it('normalizes versions', () => {
    expect(normalizeVersion(' v1.2.3 ')).toBe('1.2.3');
    expect(normalizeVersion('V2.0')).toBe('2.0');
  });

  it('compares versions', () => {
    expect(compareVersions('1.10.0', '1.2.0')).toBe(1);
    expect(compareVersions('1.0.1', '1.0')).toBe(1);
    expect(compareVersions('1.0', '1.0.0')).toBe(0);
    expect(compareVersions('1.0.0', '1.0.0-beta.1')).toBe(1);
    expect(compareVersions('1.0.0-beta.2', '1.0.0-beta.1')).toBe(1);
    expect(compareVersions('0.9.9', '1.0.0')).toBe(-1);
  });

  it('detects newer versions only for valid input', () => {
    expect(isNewerVersion('v1.1.0', '1.0.0')).toBe(true);
    expect(isNewerVersion('1.0.0', '1.0.0')).toBe(false);
    expect(isNewerVersion('latest', '1.0.0')).toBe(false);
  });
});

describe('checkForGitHubUpdate', () => {
  const release = {
    tag_name: 'v1.2.0',
    name: '이야기샘 1.2.0',
    body: '## 변경사항\n- 기능 추가',
    html_url: 'https://github.com/creatorjosephkr/Iyagi-Saem-Studio/releases/tag/v1.2.0',
    published_at: '2026-12-10T00:00:00Z',
    draft: false,
    prerelease: false,
  };

  it('reports update when newer', async () => {
    const info = await checkForGitHubUpdate('1.0.0', mockFetch(200, release));
    expect(info).toMatchObject({
      hasUpdate: true,
      currentVersion: '1.0.0',
      latestVersion: '1.2.0',
      releaseNotes: release.body,
      releaseUrl: release.html_url,
    });
  });

  it('reports no update for same or older', async () => {
    expect((await checkForGitHubUpdate('1.2.0', mockFetch(200, release)))?.hasUpdate).toBe(false);
    expect((await checkForGitHubUpdate('2.0.0', mockFetch(200, release)))?.hasUpdate).toBe(false);
  });

  it('ignores drafts and prereleases', async () => {
    expect(await checkForGitHubUpdate('1.0.0', mockFetch(200, { ...release, draft: true }))).toBeNull();
    expect(
      await checkForGitHubUpdate('1.0.0', mockFetch(200, { ...release, prerelease: true })),
    ).toBeNull();
  });

  it('returns null on http/network errors', async () => {
    expect(await checkForGitHubUpdate('1.0.0', mockFetch(404, { message: 'Not Found' }))).toBeNull();
    const failing = vi.fn(async () => {
      throw new Error('offline');
    }) as unknown as typeof fetch;
    expect(await checkForGitHubUpdate('1.0.0', failing)).toBeNull();
  });

  it('falls back to latest release page for invalid url', async () => {
    const info = await checkForGitHubUpdate(
      '1.0.0',
      mockFetch(200, { ...release, html_url: 'javascript:alert(1)' }),
    );
    expect(info?.releaseUrl).toBe(GITHUB_LATEST_RELEASE_PAGE);
  });
});

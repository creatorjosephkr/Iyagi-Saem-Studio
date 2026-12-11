import type { UpdateInfo } from '../../shared/types';

export const GITHUB_OWNER = 'creatorjosephkr';
export const GITHUB_REPO = 'Iyagi-Saem-Studio';
export const GITHUB_LATEST_RELEASE_API = `https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/releases/latest`;
export const GITHUB_LATEST_RELEASE_PAGE = `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/releases/latest`;

const VERSION_PATTERN = /^\d+(\.\d+)*(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/;

export function normalizeVersion(raw: string): string {
  return String(raw ?? '')
    .trim()
    .replace(/^v/i, '');
}

function isValidVersion(v: string): boolean {
  return VERSION_PATTERN.test(v);
}

function splitVersion(v: string): { core: number[]; pre: string[] } {
  const withoutBuild = v.split('+')[0];
  const dashIdx = withoutBuild.indexOf('-');
  const corePart = dashIdx >= 0 ? withoutBuild.slice(0, dashIdx) : withoutBuild;
  const prePart = dashIdx >= 0 ? withoutBuild.slice(dashIdx + 1) : '';
  return {
    core: corePart.split('.').map((n) => Number.parseInt(n, 10) || 0),
    pre: prePart ? prePart.split('.') : [],
  };
}

export function compareVersions(a: string, b: string): number {
  const va = splitVersion(normalizeVersion(a));
  const vb = splitVersion(normalizeVersion(b));
  const len = Math.max(va.core.length, vb.core.length);
  for (let i = 0; i < len; i += 1) {
    const x = va.core[i] ?? 0;
    const y = vb.core[i] ?? 0;
    if (x !== y) return x > y ? 1 : -1;
  }
  // Release > prerelease
  if (va.pre.length === 0 && vb.pre.length === 0) return 0;
  if (va.pre.length === 0) return 1;
  if (vb.pre.length === 0) return -1;
  const plen = Math.max(va.pre.length, vb.pre.length);
  for (let i = 0; i < plen; i += 1) {
    const x = va.pre[i];
    const y = vb.pre[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    const xNum = /^\d+$/.test(x);
    const yNum = /^\d+$/.test(y);
    if (xNum && yNum) {
      const dx = Number(x);
      const dy = Number(y);
      if (dx !== dy) return dx > dy ? 1 : -1;
    } else if (xNum !== yNum) {
      return xNum ? -1 : 1;
    } else if (x !== y) {
      return x > y ? 1 : -1;
    }
  }
  return 0;
}

export function isNewerVersion(latest: string, current: string): boolean {
  const l = normalizeVersion(latest);
  const c = normalizeVersion(current);
  if (!isValidVersion(l) || !isValidVersion(c)) return false;
  return compareVersions(l, c) > 0;
}

interface GitHubReleaseResponse {
  tag_name?: string;
  name?: string | null;
  body?: string | null;
  html_url?: string;
  published_at?: string | null;
  draft?: boolean;
  prerelease?: boolean;
}

export async function checkForGitHubUpdate(
  currentVersion: string,
  fetchImpl: typeof fetch = fetch,
): Promise<UpdateInfo | null> {
  const normalizedCurrent = normalizeVersion(currentVersion);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetchImpl(GITHUB_LATEST_RELEASE_API, {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': `Iyagi-Saem-Studio/${normalizedCurrent}`,
        'X-GitHub-Api-Version': '2022-11-28',
      },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data = (await res.json()) as GitHubReleaseResponse;
    if (!data || data.draft || data.prerelease || !data.tag_name) return null;

    const latestVersion = normalizeVersion(data.tag_name);
    const releaseUrl =
      typeof data.html_url === 'string' && /^https?:\/\//i.test(data.html_url)
        ? data.html_url
        : GITHUB_LATEST_RELEASE_PAGE;

    return {
      hasUpdate: isNewerVersion(latestVersion, normalizedCurrent),
      currentVersion: normalizedCurrent,
      latestVersion,
      releaseName: (data.name ?? '').trim() || data.tag_name,
      releaseNotes: data.body ?? '',
      releaseUrl,
      publishedAt: data.published_at ?? undefined,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

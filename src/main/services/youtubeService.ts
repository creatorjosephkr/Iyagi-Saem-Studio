import { shell } from 'electron';
import fs from 'node:fs';
import http from 'node:http';
import { Readable } from 'node:stream';
import { google } from 'googleapis';
import type {
  AppSettings,
  ProjectData,
  UploadProgressEvent,
  YouTubeUploadConfig,
} from '../../shared/types';
import type { SettingsStore, YouTubeTokens } from '../settingsStore';

const YOUTUBE_SCOPES = [
  'https://www.googleapis.com/auth/youtube.upload',
  'https://www.googleapis.com/auth/youtube.readonly',
];

function createOAuthClient(clientId: string, clientSecret: string, redirectUri?: string) {
  return new google.auth.OAuth2(clientId, clientSecret, redirectUri);
}

export async function connectYouTubeAccount(
  settingsStore: SettingsStore,
): Promise<AppSettings['youtubeConnectedChannel']> {
  const { clientId, clientSecret } = await settingsStore.getYouTubeCredentials();
  if (!clientId || !clientSecret) {
    throw new Error('설정에서 YouTube OAuth Client ID와 Client Secret을 먼저 입력해주세요.');
  }

  return new Promise((resolve, reject) => {
    const server = http.createServer();
    let settled = false;

    const cleanup = () => {
      try {
        server.close();
      } catch {
        // ignore
      }
    };

    const timeout = setTimeout(() => {
      if (!settled) {
        settled = true;
        cleanup();
        reject(new Error('YouTube OAuth 인증 시간이 초과되었습니다 (3분).'));
      }
    }, 180_000);

    server.on('request', async (req, res) => {
      if (!req.url) return;
      const url = new URL(req.url, 'http://127.0.0.1');
      if (url.pathname !== '/oauth2callback') {
        res.writeHead(404);
        res.end('Not found');
        return;
      }

      const code = url.searchParams.get('code');
      const error = url.searchParams.get('error');

      if (error || !code) {
        res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end('<h2>인증이 취소되었거나 실패했습니다. 이 창을 닫아주세요.</h2>');
        if (!settled) {
          settled = true;
          clearTimeout(timeout);
          cleanup();
          reject(new Error(`Google OAuth 실패: ${error || '인증 코드 없음'}`));
        }
        return;
      }

      try {
        const addr = server.address();
        const port = typeof addr === 'object' && addr ? addr.port : 0;
        const redirectUri = `http://127.0.0.1:${port}/oauth2callback`;
        const oauth2Client = createOAuthClient(clientId, clientSecret, redirectUri);
        const { tokens } = await oauth2Client.getToken(code);
        oauth2Client.setCredentials(tokens);

        const yt = google.youtube({ version: 'v3', auth: oauth2Client });
        const channelRes = await yt.channels.list({
          part: ['snippet'],
          mine: true,
        });
        const ch = channelRes.data.items?.[0];
        const channelInfo = {
          id: ch?.id || 'connected',
          title: ch?.snippet?.title || '연결된 채널',
          thumbnailUrl: ch?.snippet?.thumbnails?.default?.url || undefined,
        };

        await settingsStore.setYouTubeAuth(tokens as YouTubeTokens, channelInfo);

        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(
          '<div style="font-family:sans-serif;padding:40px;text-align:center;"><h2>YouTube 채널 연결 완료!</h2><p>이 브라우저 창을 닫고 이야기샘 스튜디오로 돌아가세요.</p></div>',
        );

        if (!settled) {
          settled = true;
          clearTimeout(timeout);
          cleanup();
          resolve(channelInfo);
        }
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end('<h2>토큰 교환 중 오류가 발생했습니다.</h2>');
        if (!settled) {
          settled = true;
          clearTimeout(timeout);
          cleanup();
          reject(err);
        }
      }
    });

    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      const redirectUri = `http://127.0.0.1:${port}/oauth2callback`;
      const oauth2Client = createOAuthClient(clientId, clientSecret, redirectUri);
      const authUrl = oauth2Client.generateAuthUrl({
        access_type: 'offline',
        prompt: 'consent',
        scope: YOUTUBE_SCOPES,
      });
      void shell.openExternal(authUrl);
    });
  });
}

export async function disconnectYouTubeAccount(settingsStore: SettingsStore): Promise<void> {
  await settingsStore.setYouTubeAuth(null, undefined);
}

export async function uploadVideoToYouTube(options: {
  settingsStore: SettingsStore;
  project: ProjectData;
  config: YouTubeUploadConfig;
  onProgress: (ev: UploadProgressEvent) => void;
}): Promise<{
  videoId: string;
  watchUrl: string;
  studioUrl: string;
  thumbnailUploaded?: boolean;
  thumbnailWarning?: string;
}> {
  const { settingsStore, project, config, onProgress } = options;

  if (!project.exportedVideoPath || !fs.existsSync(project.exportedVideoPath)) {
    throw new Error('업로드할 인코딩된 영상 파일이 없습니다. 먼저 편집기에서 영상을 내보내기 해주세요.');
  }

  const { clientId, clientSecret, tokens } = await settingsStore.getYouTubeCredentials();
  if (!clientId || !clientSecret || !tokens) {
    throw new Error('YouTube 계정이 연결되어 있지 않습니다. 설정에서 채널을 연결해주세요.');
  }

  const oauth2Client = createOAuthClient(clientId, clientSecret);
  oauth2Client.setCredentials(tokens);

  // Persist refreshed access/refresh tokens so subsequent uploads stay authorized
  oauth2Client.on('tokens', (newTokens) => {
    const merged: YouTubeTokens = {
      ...tokens,
      ...(newTokens as YouTubeTokens),
      refresh_token: newTokens.refresh_token || tokens.refresh_token,
    };
    void settingsStore.getPublicSettings().then((pub) =>
      settingsStore.setYouTubeAuth(merged, pub.youtubeConnectedChannel),
    );
  });

  const yt = google.youtube({ version: 'v3', auth: oauth2Client });
  const fileStat = fs.statSync(project.exportedVideoPath);
  const totalBytes = Math.max(1, fileStat.size);

  const safeTitle = (config.title || project.plan.selectedTitle || project.name || '새 영상')
    .replace(/[<>]/g, '')
    .trim()
    .slice(0, 100) || '새 영상';

  let description = (config.description || '').replace(/[<>]/g, '');
  const rawTags = [...(config.tags || [])]
    .map((t) => t.replace(/[<>]/g, '').trim())
    .filter(Boolean);
  if (project.format === 'shorts' && config.autoAppendShortsTag) {
    if (!description.toLowerCase().includes('#shorts')) {
      description = `${description.trim()}\n\n#Shorts`.trim();
    }
    if (!rawTags.some((t) => t.toLowerCase() === 'shorts')) {
      rawTags.unshift('Shorts');
    }
  }
  const tags: string[] = [];
  let tagChars = 0;
  for (const t of rawTags) {
    const nextChars = tagChars + t.length + (tags.length > 0 ? 1 : 0);
    if (nextChars > 480) break;
    tags.push(t);
    tagChars = nextChars;
  }

  onProgress({
    projectId: project.id,
    phase: 'uploading_video',
    percent: 1,
    message: 'YouTube 서버로 영상 업로드 시작...',
  });

  const statusPayload: {
    privacyStatus: string;
    selfDeclaredMadeForKids: boolean;
    publishAt?: string;
  } = {
    privacyStatus: config.scheduledAt ? 'private' : config.privacyStatus,
    selfDeclaredMadeForKids: config.madeForKids,
  };
  if (config.scheduledAt) {
    const scheduledDate = new Date(config.scheduledAt);
    if (!Number.isNaN(scheduledDate.getTime())) {
      statusPayload.publishAt = scheduledDate.toISOString();
    }
  }

  let insertRes;
  try {
    insertRes = await yt.videos.insert(
      {
        part: ['snippet', 'status'],
        requestBody: {
          snippet: {
            title: safeTitle,
            description,
            tags,
            categoryId: config.categoryId || '24',
            defaultLanguage: 'ko',
          },
          status: statusPayload,
        },
        media: {
          body: fs.createReadStream(project.exportedVideoPath),
        },
      },
      {
        onUploadProgress: (evt) => {
          const pct = Math.min(95, Math.round((evt.bytesRead / totalBytes) * 95));
          onProgress({
            projectId: project.id,
            phase: 'uploading_video',
            percent: pct,
            message: `영상 업로드 중... ${pct}%`,
          });
        },
      },
    );
  } catch (err: unknown) {
    const anyErr = err as {
      message?: string;
      response?: { status?: number; data?: { error?: string | { message?: string; errors?: Array<{ reason?: string; message?: string }> } } };
    };
    const apiErr = anyErr?.response?.data?.error;
    const apiMsg =
      typeof apiErr === 'string'
        ? apiErr
        : apiErr?.message || apiErr?.errors?.[0]?.message || anyErr?.message || String(err);
    const reason = typeof apiErr === 'object' ? apiErr?.errors?.[0]?.reason : undefined;
    const status = anyErr?.response?.status;

    if (
      status === 401 ||
      apiMsg.toLowerCase().includes('invalid_grant') ||
      apiMsg.toLowerCase().includes('invalid credentials')
    ) {
      throw new Error(
        'YouTube 인증 토큰이 만료되었거나 유효하지 않습니다. 설정에서 YouTube 채널 연결을 해제한 뒤 다시 연결해주세요.',
      );
    }
    if (reason === 'youtubeSignupRequired') {
      throw new Error('연결된 Google 계정에 YouTube 채널이 생성되어 있지 않습니다.');
    }
    if (reason === 'uploadLimitExceeded') {
      throw new Error('YouTube 일일 업로드 한도를 초과했습니다. 잠시 후 다시 시도해주세요.');
    }
    throw new Error(`YouTube 업로드 실패${status ? ` (${status})` : ''}: ${apiMsg}`);
  }

  const videoId = insertRes.data.id;
  if (!videoId) {
    throw new Error('YouTube API가 업로드된 videoId를 반환하지 않았습니다.');
  }

  const thumbPath = config.thumbnailPath || project.thumbnail.outputPath;
  let thumbnailUploaded = false;
  let thumbnailWarning: string | undefined;

  if (thumbPath && fs.existsSync(thumbPath)) {
    const thumbBuf = await fs.promises.readFile(thumbPath);
    if (thumbBuf.length > 2 * 1024 * 1024) {
      thumbnailWarning = `썸네일 파일 크기(${(thumbBuf.length / (1024 * 1024)).toFixed(2)}MB)가 YouTube 2MB 제한을 초과해 등록되지 않았습니다.`;
    } else {
      const mimeType =
        thumbPath.toLowerCase().endsWith('.jpg') || thumbPath.toLowerCase().endsWith('.jpeg')
          ? 'image/jpeg'
          : 'image/png';
      const backoffMs = [2500, 3500, 5000, 7000];

      for (let attempt = 0; attempt < backoffMs.length; attempt++) {
        onProgress({
          projectId: project.id,
          phase: 'uploading_thumbnail',
          percent: 96 + Math.min(3, attempt),
          message:
            attempt === 0
              ? '커스텀 썸네일 등록 중...'
              : `커스텀 썸네일 등록 재시도 중 (${attempt}/${backoffMs.length - 1})...`,
        });
        await new Promise((r) => setTimeout(r, backoffMs[attempt]));
        try {
          await yt.thumbnails.set({
            videoId,
            media: {
              mimeType,
              body: Readable.from(thumbBuf),
            },
          });
          thumbnailUploaded = true;
          thumbnailWarning = undefined;
          break;
        } catch (err) {
          const anyErr = err as {
            response?: {
              status?: number;
              data?: {
                error?:
                  | { message?: string; errors?: Array<{ reason?: string; message?: string }> }
                  | string;
              };
            };
            message?: string;
          };
          const status = anyErr?.response?.status;
          const apiErr = anyErr?.response?.data?.error;
          const reason = typeof apiErr === 'object' ? apiErr?.errors?.[0]?.reason : undefined;
          const apiMsg =
            typeof apiErr === 'string'
              ? apiErr
              : apiErr?.message || apiErr?.errors?.[0]?.message || anyErr?.message || String(err);
          console.warn(`Thumbnail upload attempt ${attempt + 1} failed:`, status, reason, apiMsg);

          if (status === 403 || reason === 'forbidden' || reason === 'insufficientPermissions') {
            thumbnailWarning =
              project.format === 'shorts'
                ? 'YouTube 정책상 쇼츠(Shorts) 커스텀 썸네일 등록이 제한되었거나 채널 전화번호 인증(중급 기능)이 필요합니다. YouTube 앱/스튜디오에서 썸네일을 설정해주세요.'
                : '채널의 맞춤 썸네일 권한(전화번호 인증 / 중급 기능)이 없어 썸네일이 등록되지 않았습니다. YouTube Studio에서 인증 후 등록해주세요.';
            break;
          }
          if (status === 400 || reason === 'invalidImage') {
            thumbnailWarning = `썸네일 이미지 형식 오류로 등록되지 않았습니다 (${apiMsg}).`;
            break;
          }
          if (attempt === backoffMs.length - 1) {
            thumbnailWarning = `썸네일 자동 등록에 실패했습니다 (${apiMsg}). YouTube Studio에서 직접 등록해주세요.`;
          }
        }
      }
    }
  }

  const watchUrl =
    project.format === 'shorts'
      ? `https://www.youtube.com/shorts/${videoId}`
      : `https://www.youtube.com/watch?v=${videoId}`;
  const studioUrl = `https://studio.youtube.com/video/${videoId}/edit`;

  onProgress({
    projectId: project.id,
    phase: 'completed',
    percent: 100,
    message: thumbnailWarning
      ? `영상 업로드 완료 (썸네일 안내: ${thumbnailWarning})`
      : thumbnailUploaded
        ? '유튜브 영상 및 썸네일 업로드 완료!'
        : '유튜브 업로드 완료!',
    videoId,
    watchUrl,
    studioUrl,
  });

  return { videoId, watchUrl, studioUrl, thumbnailUploaded, thumbnailWarning };
}

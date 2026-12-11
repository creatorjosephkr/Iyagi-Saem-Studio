import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { v4 as uuidv4 } from 'uuid';
import { buildSubtitlesFromWords } from '../../shared/timelineUtils';
import type { SubtitlePresetId, SubtitleSegment, SubtitleWord, VideoFormat } from '../../shared/types';
import { resolveWhisperCliPath } from './ffmpegService';

const execFileAsync = promisify(execFile);

export async function transcribeWithWhisperLocal(options: {
  customWhisperPath?: string;
  audioWavPath: string;
  format: VideoFormat;
  presetId: SubtitlePresetId;
}): Promise<{ words: SubtitleWord[]; segments: SubtitleSegment[] }> {
  const whisperBin = await resolveWhisperCliPath(options.customWhisperPath);
  if (!whisperBin) {
    throw new Error(
      '로컬 whisper-cli를 찾을 수 없습니다. 설정에서 Whisper 경로를 지정하거나 STT 엔진을 Gemini로 선택해주세요.',
    );
  }

  const outBase = path.join(path.dirname(options.audioWavPath), `whisper_${Date.now()}`);
  await execFileAsync(
    whisperBin,
    ['-f', options.audioWavPath, '-l', 'ko', '-ojf', '-of', outBase],
    { timeout: 180_000 },
  );

  const jsonPath = `${outBase}.json`;
  const raw = await fs.readFile(jsonPath, 'utf8');
  const parsed = JSON.parse(raw) as {
    transcription?: Array<{
      offsets?: { from: number; to: number };
      text?: string;
      tokens?: Array<{ text: string; offsets?: { from: number; to: number } }>;
    }>;
  };

  const words: SubtitleWord[] = [];
  for (const item of parsed.transcription || []) {
    if (item.tokens && item.tokens.length > 0) {
      let currentWord = '';
      let wordStart = 0;
      let wordEnd = 0;
      for (const tok of item.tokens) {
        const txt = tok.text || '';
        if (txt.startsWith('[')) continue;
        const tStart = (tok.offsets?.from ?? item.offsets?.from ?? 0) / 1000;
        const tEnd = (tok.offsets?.to ?? item.offsets?.to ?? 0) / 1000;
        if (txt.startsWith(' ') && currentWord.trim()) {
          words.push({ word: currentWord.trim(), startSec: wordStart, endSec: wordEnd });
          currentWord = txt.trimStart();
          wordStart = tStart;
          wordEnd = tEnd;
        } else {
          if (!currentWord) wordStart = tStart;
          currentWord += txt;
          wordEnd = tEnd;
        }
      }
      if (currentWord.trim()) {
        words.push({ word: currentWord.trim(), startSec: wordStart, endSec: wordEnd });
      }
    } else if (item.text && item.offsets) {
      const tokens = item.text.trim().split(/\s+/).filter(Boolean);
      const fromSec = item.offsets.from / 1000;
      const toSec = Math.max(fromSec + 0.2, item.offsets.to / 1000);
      const step = (toSec - fromSec) / Math.max(1, tokens.length);
      tokens.forEach((w, idx) => {
        words.push({
          word: w,
          startSec: fromSec + idx * step,
          endSec: fromSec + (idx + 1) * step,
        });
      });
    }
  }

  const segments = buildSubtitlesFromWords(words, options.format, options.presetId, uuidv4);
  return { words, segments };
}

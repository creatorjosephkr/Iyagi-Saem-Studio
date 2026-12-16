import { describe, expect, it } from 'vitest';
import {
  WHISPER_DEFAULT_MODEL_FILENAME,
  parseWhisperJsonToWords,
} from '../src/main/services/whisperService';

describe('whisperService', () => {
  it('uses ggml-large-v3-turbo-q5_0.bin as default model', () => {
    expect(WHISPER_DEFAULT_MODEL_FILENAME).toBe('ggml-large-v3-turbo-q5_0.bin');
  });

  it('recovers clean item.text onto valid token timestamps when BPE tokens contain UTF-8 replacement chars', () => {
    const words = parseWhisperJsonToWords({
      transcription: [
        {
          offsets: { from: 0, to: 7000 },
          text: ' 안녕하세요 반갑습니다',
          tokens: [
            { text: '[_BEG_]', t_dtw: 0, offsets: { from: 0, to: 0 } },
            { text: ' 안\uFFFD', t_dtw: 120, offsets: { from: 1200, to: 2400 } },
            { text: ' 반갑습니다', t_dtw: 240, offsets: { from: 2400, to: 4000 } },
          ],
        },
      ],
    });

    expect(words.map((w) => w.word)).toEqual(['안녕하세요', '반갑습니다']);
    expect(words[0].startSec).toBeCloseTo(1.2, 2);
    expect(words[1].endSec).toBeGreaterThanOrEqual(3.0);
    expect(words[1].endSec).toBeLessThanOrEqual(4.0);
  });

  it('uses t_dtw timestamps accurately when tokens are clean and match', () => {
    const words = parseWhisperJsonToWords({
      transcription: [
        {
          offsets: { from: 0, to: 5000 },
          text: ' 첫째 둘째',
          tokens: [
            { text: '[_BEG_]', t_dtw: 0, offsets: { from: 0, to: 0 } },
            { text: ' 첫째', t_dtw: 150, offsets: { from: 100, to: 400 } },
            { text: ' 둘째', t_dtw: 310, offsets: { from: 400, to: 800 } },
          ],
        },
      ],
    });

    expect(words[0]).toEqual({ word: '첫째', startSec: 1.5, endSec: 3.1 });
    expect(words[1].word).toBe('둘째');
    expect(words[1].startSec).toBe(3.1);
    expect(words[1].endSec).toBeCloseTo(3.975, 3);
  });

  it('caps the final DTW token end instead of stretching across long trailing silence', () => {
    const words = parseWhisperJsonToWords({
      transcription: [
        {
          offsets: { from: 0, to: 8000 },
          text: ' 안녕하세요 끝입니다',
          tokens: [
            { text: '[_BEG_]', t_dtw: 0 },
            { text: ' 안녕하세요', t_dtw: 50 },
            { text: ' 끝입니다', t_dtw: 120 },
          ],
        },
      ],
    });

    expect(words[0]).toEqual({ word: '안녕하세요', startSec: 0.5, endSec: 1.2 });
    expect(words[1].word).toBe('끝입니다');
    expect(words[1].startSec).toBe(1.2);
    expect(words[1].endSec).toBeLessThanOrEqual(2.2);
  });

  it('ignores non-monotonic backwards DTW outliers', () => {
    const words = parseWhisperJsonToWords({
      transcription: [
        {
          offsets: { from: 0, to: 5000 },
          text: ' 하나 둘 셋',
          tokens: [
            { text: ' 하나', t_dtw: 100 },
            { text: ' 둘', t_dtw: 20 },
            { text: ' 셋', t_dtw: 220 },
          ],
        },
      ],
    });

    expect(words[0].startSec).toBe(1.0);
    expect(words[2].startSec).toBe(2.2);
  });

  it('falls back to item.text onto token curve when tokens mismatch item.text', () => {
    const words = parseWhisperJsonToWords({
      transcription: [
        {
          offsets: { from: 1000, to: 4000 },
          text: ' 오늘 날씨 좋네요',
          tokens: [
            { text: ' 오늘', offsets: { from: 1000, to: 2000 } },
            { text: ' 깨진토큰', offsets: { from: 2000, to: 4000 } },
          ],
        },
      ],
    });

    expect(words.map((w) => w.word)).toEqual(['오늘', '날씨', '좋네요']);
    expect(words[0].startSec).toBeGreaterThanOrEqual(1);
    expect(words[2].endSec).toBeLessThanOrEqual(4.05);
  });

  it('preserves per-word token timestamps when tokens are clean and match', () => {
    const words = parseWhisperJsonToWords({
      transcription: [
        {
          offsets: { from: 500, to: 3500 },
          text: ' [음악] 테스트 음성입니다',
          tokens: [
            { text: '[_BEG_]', offsets: { from: 500, to: 500 } },
            { text: ' [음악]', offsets: { from: 500, to: 900 } },
            { text: ' 테스트', offsets: { from: 1000, to: 1800 } },
            { text: ' 음성', offsets: { from: 1900, to: 2500 } },
            { text: '입니다', offsets: { from: 2500, to: 3200 } },
          ],
        },
      ],
    });

    expect(words).toEqual([
      { word: '테스트', startSec: 1.0, endSec: 1.8 },
      { word: '음성입니다', startSec: 1.9, endSec: 3.2 },
    ]);
  });
});

/**
 * Shared Web Audio API stereo metering bus for timeline preview playback.
 * Connects HTMLVideoElement / HTMLAudioElement instances once via WeakMap,
 * routes audio cleanly to speakers, and exposes L/R dB & clip measurements.
 */

export interface StereoMeterSample {
  leftDb: number;
  rightDb: number;
  leftClip: boolean;
  rightClip: boolean;
}

class AudioMeterBus {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private analyserL: AnalyserNode | null = null;
  private analyserR: AnalyserNode | null = null;
  private connectedElements = new WeakSet<HTMLMediaElement>();
  private bufL: Float32Array<ArrayBuffer> | null = null;
  private bufR: Float32Array<ArrayBuffer> | null = null;

  private ensureContext(): boolean {
    if (this.ctx) return true;
    if (typeof window === 'undefined') return false;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return false;
    try {
      const ctx = new AudioCtx();
      const masterGain = ctx.createGain();
      masterGain.gain.value = 1;

      const splitter = ctx.createChannelSplitter(2);
      const analyserL = ctx.createAnalyser();
      const analyserR = ctx.createAnalyser();
      analyserL.fftSize = 512;
      analyserR.fftSize = 512;
      analyserL.smoothingTimeConstant = 0.82;
      analyserR.smoothingTimeConstant = 0.82;

      masterGain.connect(ctx.destination);
      masterGain.connect(splitter);
      splitter.connect(analyserL, 0);
      splitter.connect(analyserR, 1);

      this.ctx = ctx;
      this.masterGain = masterGain;
      this.analyserL = analyserL;
      this.analyserR = analyserR;
      this.bufL = new Float32Array(new ArrayBuffer(analyserL.fftSize * 4));
      this.bufR = new Float32Array(new ArrayBuffer(analyserR.fftSize * 4));
      return true;
    } catch {
      return false;
    }
  }

  connectElement(el: HTMLMediaElement | null | undefined): void {
    if (!el || this.connectedElements.has(el)) return;
    if (!this.ensureContext() || !this.ctx || !this.masterGain) return;
    try {
      if (!el.crossOrigin) {
        el.crossOrigin = 'anonymous';
      }
      const source = this.ctx.createMediaElementSource(el);
      source.connect(this.masterGain);
      this.connectedElements.add(el);
    } catch {
      // Element already connected or unsupported; ignore safely
    }
  }

  resume(): void {
    if (this.ctx && this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
  }

  readLevels(): StereoMeterSample {
    if (!this.analyserL || !this.analyserR || !this.bufL || !this.bufR) {
      return { leftDb: -Infinity, rightDb: -Infinity, leftClip: false, rightClip: false };
    }
    this.analyserL.getFloatTimeDomainData(this.bufL);
    this.analyserR.getFloatTimeDomainData(this.bufR);

    const measure = (buf: Float32Array): { db: number; clip: boolean } => {
      let sumSq = 0;
      let peak = 0;
      for (let i = 0; i < buf.length; i++) {
        const v = Math.abs(buf[i]);
        sumSq += v * v;
        if (v > peak) peak = v;
      }
      const rms = Math.sqrt(sumSq / buf.length);
      // Blend RMS with peak slightly for natural, musical loudness feel
      const blended = rms * 0.72 + peak * 0.28;
      const db = blended > 1e-5 ? 20 * Math.log10(blended) : -Infinity;
      const clip = peak >= 0.995;
      return { db, clip };
    };

    const l = measure(this.bufL);
    const r = measure(this.bufR);
    return {
      leftDb: l.db,
      rightDb: r.db,
      leftClip: l.clip,
      rightClip: r.clip,
    };
  }
}

export const audioMeterBus = new AudioMeterBus();

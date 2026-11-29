import {ShotVisualKind} from './types.ts';

/**
 * Procedural Web Audio synthesizer for cricket sound effects.
 * Zero external audio assets; activates cleanly after user interaction.
 */
export class SoundEffects {
  private ctx: AudioContext | null = null;
  muted = false;

  private ensureContext(): AudioContext | null {
    if (this.muted) return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as {webkitAudioContext?: typeof AudioContext})
          .webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  playShot(kind: ShotVisualKind): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    switch (kind) {
      case 'dot':
        this.playWoodTap(ctx, now, 220, 0.08);
        break;
      case 'run':
        this.playWoodTap(ctx, now, 340, 0.1);
        this.playTone(ctx, now + 0.04, 523.25, 0.09, 'triangle', 0.08);
        break;
      case 'four':
        this.playWoodTap(ctx, now, 420, 0.14);
        this.playChord(ctx, now + 0.05, [523.25, 659.25, 783.99], 0.28, 0.11);
        break;
      case 'six':
        this.playWoodTap(ctx, now, 480, 0.18);
        this.playChord(
          ctx,
          now + 0.06,
          [523.25, 659.25, 783.99, 1046.5],
          0.45,
          0.13
        );
        break;
      case 'wide':
      case 'noball':
        this.playTone(ctx, now, 310, 0.12, 'sawtooth', 0.06);
        this.playTone(ctx, now + 0.13, 270, 0.15, 'sawtooth', 0.06);
        break;
      case 'wicket':
        // Timber rattle + dramatic descending chord
        this.playWoodTap(ctx, now, 180, 0.16);
        this.playWoodTap(ctx, now + 0.06, 260, 0.12);
        this.playTone(ctx, now + 0.08, 220, 0.32, 'sawtooth', 0.09);
        this.playTone(ctx, now + 0.18, 164.81, 0.38, 'triangle', 0.1);
        break;
      case 'victory':
        this.playTone(ctx, now, 523.25, 0.14, 'triangle', 0.12);
        this.playTone(ctx, now + 0.12, 659.25, 0.14, 'triangle', 0.12);
        this.playTone(ctx, now + 0.24, 783.99, 0.16, 'triangle', 0.12);
        this.playChord(ctx, now + 0.36, [523.25, 659.25, 783.99, 1046.5], 0.65, 0.14);
        break;
    }
  }

  playClick(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    this.playTone(ctx, ctx.currentTime, 640, 0.04, 'sine', 0.04);
  }

  private playWoodTap(
    ctx: AudioContext,
    startTime: number,
    freq: number,
    volume: number
  ): void {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq * 1.4, startTime);
    osc.frequency.exponentialRampToValueAtTime(freq * 0.45, startTime + 0.06);
    gain.gain.setValueAtTime(volume, startTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.075);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(startTime);
    osc.stop(startTime + 0.08);
  }

  private playTone(
    ctx: AudioContext,
    startTime: number,
    freq: number,
    duration: number,
    type: OscillatorType,
    volume: number
  ): void {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, startTime);
    gain.gain.setValueAtTime(volume, startTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(startTime);
    osc.stop(startTime + duration + 0.02);
  }

  private playChord(
    ctx: AudioContext,
    startTime: number,
    freqs: number[],
    duration: number,
    volume: number
  ): void {
    const perVoice = volume / Math.max(1, freqs.length * 0.6);
    for (const freq of freqs) {
      this.playTone(ctx, startTime, freq, duration, 'triangle', perVoice);
    }
  }

  dispose(): void {
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }
}

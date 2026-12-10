// 연쇄 번개 효과음 스케줄러. 에셋(.mp3/.wav)을 import하지 않는 순수 모듈이라 Node 테스트에서 바로 쓸 수 있다.

export type ChainWave = 'sine' | 'square' | 'sawtooth' | 'triangle';

export interface ChainAudioEnv {
  ctx: AudioContext;
  master: AudioNode;
  thunder?: AudioBuffer;
  tone(type: ChainWave, f0: number, f1: number, dur: number, vol: number, delay?: number): void;
  hiss(dur: number, vol: number, freq: number, q?: number, delay?: number): void;
}

export function chainCrackles(hops: number): number {
  return hops >= 6 ? 3 : hops >= 3 ? 2 : 1;
}

export function playChain(env: ChainAudioEnv, evo: boolean, hops: number): void {
  const jitter = 0.92 + Math.random() * 0.16;
  const crackles = chainCrackles(hops);
  if (!evo) {
    env.hiss(0.045, 0.14, 4400 * jitter, 1.8, 0);
    env.tone('sawtooth', 1850 * jitter, 420 * jitter, 0.09, 0.048, 0);
    env.tone('triangle', 960 * jitter, 240 * jitter, 0.075, 0.036, 0);
    for (let i = 1; i <= crackles; i++) {
      env.hiss(0.036, 0.095 * Math.pow(0.8, i - 1), (3600 + i * 750) * jitter, 3.0, i * 0.028);
    }
    return;
  }
  env.hiss(0.06, 0.17, 5000 * jitter, 1.5, 0);
  env.tone('sawtooth', 2300 * jitter, 340 * jitter, 0.12, 0.055, 0);
  env.tone('triangle', 1240 * jitter, 220 * jitter, 0.11, 0.045, 0.008);
  for (let i = 1; i <= crackles; i++) {
    env.hiss(0.042, 0.11 * Math.pow(0.82, i - 1), (4000 + i * 700) * jitter, 2.8, i * 0.024);
  }
  const buffer = env.thunder;
  if (!buffer) {
    env.tone('sine', 130, 42, 0.28, 0.17, 0.01);
    env.hiss(0.24, 0.13, 420, 0.7, 0.015);
    return;
  }
  const { ctx } = env;
  const at = ctx.currentTime;
  const length = Math.min(buffer.duration, 0.42);
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  source.playbackRate.value = 0.97 + Math.random() * 0.08;
  // 뭉개지는 저음 붐을 걷어낸다
  const filter = ctx.createBiquadFilter();
  filter.type = 'highpass';
  filter.frequency.value = 115;
  filter.Q.value = 0.7;
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.22, at);
  gain.gain.setValueAtTime(0.22, at + length * 0.18);
  gain.gain.exponentialRampToValueAtTime(0.001, at + length);
  source.connect(filter);
  filter.connect(gain);
  gain.connect(env.master);
  source.start(at, 0, length);
}

// 리플레이를 재생할 엔진을 기록의 규칙 버전으로 고른다. 재생 전용이다:
// 발급·구간 확정·검증은 지금 엔진(defs.ts의 rulesFor)만 쓰므로 폐기한 버전은 순위에 오를 수 없다.

import { rulesFor } from './defs.ts';
import * as legacyDefs from './legacy/defs.ts';
import * as legacy from './legacy/sim.ts';
import { type SimState, beginSegment, createSim, segmentDue, step } from './sim.ts';
import type { InputFrame } from './input.ts';

export interface ReplayEngine {
  createSim(seed: number): SimState;
  step(s: SimState, inp: InputFrame): void;
  segmentDue(s: SimState): boolean;
  beginSegment(s: SimState, seed: number): void;
}

/** 재생할 수 없는 버전이면 null. */
export function replayEngineFor(version: number): ReplayEngine | null {
  const current = rulesFor(version);
  if (current) {
    return { createSim: (seed) => createSim(seed, true, current.segmentFrames), step, segmentDue, beginSegment };
  }
  const old = legacyDefs.rulesFor(version);
  if (old) {
    return {
      createSim: (seed) => legacy.createSim(seed, true, old.segmentFrames),
      step: legacy.step,
      segmentDue: legacy.segmentDue,
      beginSegment: legacy.beginSegment,
    };
  }
  return null;
}

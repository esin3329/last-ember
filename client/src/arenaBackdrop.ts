// 전장 배경 장식용 순수 헬퍼. DOM/canvas 의존 없음 (테스트 용이).

export const MOTE_COUNT = 32;

export interface MotePoint {
  x: number;
  y: number;
  /** 0..1 */
  alpha: number;
  /** world px */
  radius: number;
}

/** 결정적 [0,1) 해시 (정수 시드). */
export function hash01(n: number): number {
  let h = (Math.imul(n | 0, 0x9e3779b1) + 0x7f4a7c15) | 0;
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

export function createMote(): MotePoint {
  return { x: 0, y: 0, alpha: 0, radius: 1 };
}

/**
 * i번째 먼지 입자를 time(초)에서의 위치로 계산해 out에 기록한다. 할당 없음.
 * reduced=true면 time=0 고정(정지).
 */
export function computeMote(
  i: number,
  time: number,
  arena: number,
  reduced: boolean,
  out: MotePoint,
): MotePoint {
  const t = reduced ? 0 : time;
  const bx = hash01(i * 4 + 1) * arena;
  const by = hash01(i * 4 + 2) * arena;
  const speed = 6 + hash01(i * 4 + 3) * 10; // px/s
  const ang = hash01(i * 4 + 4) * Math.PI * 2;
  const phase = hash01(i + 977) * Math.PI * 2;
  const wob = 14 + hash01(i + 313) * 18;
  let x = (bx + Math.cos(ang) * speed * t + Math.sin(t * 0.35 + phase) * wob) % arena;
  let y = (by + Math.sin(ang) * speed * t + Math.cos(t * 0.29 + phase) * wob) % arena;
  if (x < 0) x += arena;
  if (y < 0) y += arena;
  out.x = x;
  out.y = y;
  out.alpha = reduced ? 0.14 : 0.08 + 0.1 * (0.5 + 0.5 * Math.sin(t * 0.8 + phase));
  out.radius = 1.2 + hash01(i + 59) * 1.6;
  return out;
}

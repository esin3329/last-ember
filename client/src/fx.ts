// 연출 전용 이펙트(파티클, 데미지 숫자, 링, 번개, 화면 흔들림).
// 시뮬레이션 결과에 영향을 주지 않으므로 여기서는 Math.random과 실제 프레임 시간을 써도 된다.
// 파티클은 미리 만들어 둔 풀을 재사용해서 플레이 중 가비지가 생기지 않게 한다.

import { MAX_ENEMIES } from '../../shared/sim.ts';

export interface Particle {
  x: number; y: number; vx: number; vy: number;
  life: number; max: number; size: number; color: string;
}

export interface FloatText {
  x: number; y: number; life: number; text: string; color: string; size: number;
}

export interface Ring {
  x: number; y: number; r: number; life: number; max: number; color: string;
}

export interface Bolt {
  pts: number[]; // 앵커: [시작점, 대상 1, 대상 2, …]
  path: number[]; // 앵커를 정확히 지나는 지그재그 (발사 때 한 번만 만든다)
  forks: number[]; // 진화 전용 곁가지. 가지 하나 = 점 3개(숫자 6개)
  contacts: number[]; // 접점 효과를 그릴 대상의 pts 위치(x 좌표 인덱스)
  evo: boolean; life: number; max: number;
}

export const MAX_BOLTS = 8; // 동시에 남는 번개 수 (고배속 리플레이 대비)
export const MAX_BOLT_LINKS = MAX_ENEMIES; // 한 번에 그리는 도약 수 (모든 적을 이어도 잘리지 않게)
export const MAX_LINK_SEGMENTS = 7;
/** 번개 한 줄기에서 접점 효과(광원·고리·불꽃)를 그리는 대상 수. 선은 모든 대상을 잇는다. */
export const MAX_CHAIN_CONTACTS = 24;
const HEAD_CHAIN_CONTACTS = 8; // 앞쪽 대상은 빠짐없이 표시
const BOLT_SEGMENT = 24; // 꺾임 간격(px)

/** 불투명도: 처음 40%는 그대로, 이후 부드럽게 0까지. 다시 밝아지지 않는다(깜빡임 없음). */
export function boltAlpha(b: Pick<Bolt, 'life' | 'max'>): number {
  const t = Math.min(1, Math.max(0, b.life / b.max / 0.6));
  return t * t * (3 - 2 * t);
}

const MAX_PARTICLES = 700;
const MAX_TEXTS = 48;

/** 접점 효과를 줄 대상의 pts 인덱스: 앞쪽은 모두, 나머지는 마지막 대상까지 고르게 고른다. */
function pickContacts(links: number): number[] {
  const count = Math.min(links, MAX_CHAIN_CONTACTS);
  const head = links > MAX_CHAIN_CONTACTS ? HEAD_CHAIN_CONTACTS : count;
  const out: number[] = [];
  for (let k = 0; k < count; k++) {
    // 링크 번호는 0부터. pts[0..1]은 시작점이라 한 칸 밀린다.
    const link = k < head ? k : head - 1 + Math.floor(((k - head + 1) * (links - head)) / (count - head));
    out.push((link + 1) * 2);
  }
  return out;
}

export class Fx {
  particles: Particle[] = [];
  private pool: Particle[] = [];
  texts: FloatText[] = [];
  rings: Ring[] = [];
  bolts: Bolt[] = [];
  shake = 0;
  hurt = 0; // 피격 시 붉은 화면 테두리 (1 → 0)
  flash = 0; // 화면 전체 섬광

  constructor() {
    for (let i = 0; i < MAX_PARTICLES; i++) {
      this.pool.push({ x: 0, y: 0, vx: 0, vy: 0, life: 0, max: 1, size: 2, color: '#fff' });
    }
  }

  clear(): void {
    while (this.particles.length) this.pool.push(this.particles.pop()!);
    this.texts.length = 0;
    this.rings.length = 0;
    this.bolts.length = 0;
    this.shake = 0;
    this.hurt = 0;
    this.flash = 0;
  }

  burst(x: number, y: number, color: string, count: number, speed: number, size = 3, life = 0.45): void {
    for (let i = 0; i < count; i++) {
      const p = this.pool.pop();
      if (!p) return;
      const a = Math.random() * Math.PI * 2;
      const v = speed * (0.3 + Math.random() * 0.7);
      p.x = x;
      p.y = y;
      p.vx = Math.cos(a) * v;
      p.vy = Math.sin(a) * v;
      p.max = p.life = life * (0.6 + Math.random() * 0.6);
      p.size = size * (0.6 + Math.random() * 0.8);
      p.color = color;
      this.particles.push(p);
    }
  }

  text(x: number, y: number, text: string, color: string, size = 14): void {
    if (this.texts.length >= MAX_TEXTS) this.texts.shift();
    this.texts.push({ x: x + (Math.random() - 0.5) * 14, y: y - 8, life: 0.6, text, color, size });
  }

  ring(x: number, y: number, r: number, color: string, life = 0.35): void {
    this.rings.push({ x, y, r, life, max: life, color });
  }

  bolt(pts: number[], evo = false): void {
    const anchors = pts.slice(0, (MAX_BOLT_LINKS + 1) * 2);
    if (anchors.length < 4) return;
    const path = [anchors[0], anchors[1]];
    const forks: number[] = [];
    for (let i = 2; i < anchors.length; i += 2) {
      const x0 = anchors[i - 2];
      const y0 = anchors[i - 1];
      const dx = anchors[i] - x0;
      const dy = anchors[i + 1] - y0;
      const len = Math.hypot(dx, dy) || 1;
      const ux = dx / len;
      const uy = dy / len;
      const n = Math.min(MAX_LINK_SEGMENTS, Math.max(2, Math.round(len / BOLT_SEGMENT)));
      const amp = Math.min(len * 0.14, evo ? 14 : 10);
      let side = Math.random() < 0.5 ? -1 : 1;
      for (let k = 1; k < n; k++) {
        const off = side * amp * (0.45 + Math.random() * 0.55);
        const x = x0 + (dx * k) / n - uy * off;
        const y = y0 + (dy * k) / n + ux * off;
        path.push(x, y);
        if (evo && k === n >> 1) {
          // 꺾인 바깥쪽으로 진행 방향을 따라 짧게 갈라진다
          const reach = Math.min(len * 0.28, 24);
          const mx = x + (ux * 0.45 - uy * side * 0.6) * reach;
          const my = y + (uy * 0.45 + ux * side * 0.6) * reach;
          forks.push(x, y, mx, my, mx + (ux * 0.6 - uy * side * 0.15) * reach, my + (uy * 0.6 + ux * side * 0.15) * reach);
        }
        side = -side;
      }
      path.push(anchors[i], anchors[i + 1]);
    }
    const life = evo ? 0.34 : 0.26;
    if (this.bolts.length >= MAX_BOLTS) this.bolts.shift();
    const contacts = pickContacts(anchors.length / 2 - 1);
    this.bolts.push({ pts: anchors, path, forks, contacts, evo, life, max: life });
  }

  addShake(amount: number): void {
    this.shake = Math.min(18, this.shake + amount);
  }

  update(dt: number): void {
    const ps = this.particles;
    let w = 0;
    for (let i = 0; i < ps.length; i++) {
      const p = ps[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.pool.push(p);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= 0.94;
      p.vy *= 0.94;
      ps[w++] = p;
    }
    ps.length = w;

    w = 0;
    for (const t of this.texts) {
      t.life -= dt;
      t.y -= 46 * dt;
      if (t.life > 0) this.texts[w++] = t;
    }
    this.texts.length = w;

    w = 0;
    for (const r of this.rings) {
      r.life -= dt;
      if (r.life > 0) this.rings[w++] = r;
    }
    this.rings.length = w;

    w = 0;
    for (const b of this.bolts) {
      b.life -= dt;
      if (b.life > 0) this.bolts[w++] = b;
    }
    this.bolts.length = w;

    this.shake *= Math.pow(0.0015, dt);
    if (this.shake < 0.05) this.shake = 0;
    this.hurt = Math.max(0, this.hurt - dt * 2.2);
    this.flash = Math.max(0, this.flash - dt * 3);
  }
}

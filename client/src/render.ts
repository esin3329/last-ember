// Canvas 2D 렌더러.
// 시뮬레이션은 60Hz 고정이고 화면 주사율은 제각각이므로, 이전 틱 위치(px, py)와
// 현재 위치를 alpha로 보간해서 그린다. 그리는 쪽은 상태를 읽기만 한다.
//
// 드로우 콜을 줄이기 위해 적은 종류별로 한 경로(Path)에 모아 한 번에 채우고,
// 화면 밖 개체는 그리지 않는다.

import { ARENA, BOMBER, BOSS_CHARGE, DT, Kind, PLAYER_R, Up } from '../../shared/defs.ts';
import { MAX_ENEMIES, type SimState, orbitBlades, orbitRadius } from '../../shared/sim.ts';
import { MOTE_COUNT, computeMote, createMote } from './arenaBackdrop.ts';
import bossUrl from '../assets/sprites/runtime/abyssal-core.png';
import bomberUrl from '../assets/sprites/runtime/bomber.png';
import playerUrl from '../assets/sprites/runtime/player-ember-v2.png';
import chaserUrl from '../assets/sprites/runtime/chaser.png';
import runnerUrl from '../assets/sprites/runtime/runner.png';
import tankUrl from '../assets/sprites/runtime/tank.png';
import shooterUrl from '../assets/sprites/runtime/shooter.png';
import floorUrl from '../assets/environment/runtime/arena-floor.webp';
import { type Fx, boltAlpha } from './fx.ts';

const KIND_COLOR = ['#ff5d73', '#ffa24d', '#b388ff', '#4de2c5', '#ff4fd8', '#ffe14d'];
const ELITE_COLOR = '#ffd23f';
// 연쇄 번개는 청록, 진화(뇌신)는 HUD의 진화 금색
const BOLT_STYLE = {
  base: { halo: '#1fb8ff', mid: '#5fe0ff', core: '#eafcff', width: 1, node: 5 },
  evo: { halo: '#ff9d1f', mid: '#ffd23f', core: '#fffbe0', width: 1.45, node: 7 },
};
// 프레임마다 문자열·배열을 새로 만들지 않도록 미리 만들어 둔다
const KIND_FILL = KIND_COLOR.map((c) => c + '3a');
const STUN_DASH = [3, 4];
const NO_DASH: number[] = [];
const FONTS: string[] = [];
const fontFor = (size: number): string => (FONTS[size] ??= `700 ${size}px system-ui, sans-serif`);
const PLAYER_SPRITE_SIZE = PLAYER_R * 4.7;
const PLAYER_SPRITE_PIVOT = 0.605;
export const kindColor = (k: number): string => KIND_COLOR[k];

function polygon(n: number, inner = 1): number[] {
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const r = i % 2 === 1 ? inner : 1;
    out.push(Math.cos(a) * r, Math.sin(a) * r);
  }
  return out;
}

// 반지름 1 기준의 로컬 좌표 다각형
const SHAPES: number[][] = [
  [1.35, 0, -0.9, 0.95, -0.45, 0, -0.9, -0.95], // Chaser: 화살촉
  [1.7, 0, -1, 0.8, -0.35, 0, -1, -0.8], // Runner: 가는 다트
  polygon(6), // Tank: 육각형
  [1.25, 0, 0, 1.25, -1.25, 0, 0, -1.25], // Shooter: 마름모
  polygon(16, 0.72), // Boss: 별
  polygon(12, 0.62), // Bomber: 가시 달린 기뢰
];

// 런타임에 그린 캔버스를 drawImage 소스로 쓰면 GPU 캔버스에서 매우 느리다.
// 디코드를 마친 <img>로 바꿔 쓰고, 그전까지는(또는 변환에 실패하면) 캔버스를 그대로 그린다.
interface Baked {
  source: CanvasImageSource | null;
}

function bake(canvas: HTMLCanvasElement, into: Baked = { source: null }): Baked {
  into.source = canvas;
  // toDataURL()/decode()는 동기 예외(오염된 캔버스의 SecurityError 등)를 던질 수 있다.
  // 어떤 실패든 원본 캔버스가 소스로 남도록 한다.
  try {
    const image = new Image();
    image.src = canvas.toDataURL();
    image.decode().then(() => { into.source = image; }, () => {});
  } catch {
    // 캔버스 폴백 유지
  }
  return into;
}

function glowSprite(color: string, size = 64): Baked {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grad.addColorStop(0, color);
  grad.addColorStop(0.35, color + '55');
  grad.addColorStop(1, color + '00');
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  return bake(c);
}

function loadSprite(url: string) {
  const image = new Image();
  const flash: Baked = { source: null }; // 흰색 실루엣. 원본을 읽기 전까지는 null
  image.addEventListener('load', () => {
    const c = document.createElement('canvas');
    c.width = image.naturalWidth;
    c.height = image.naturalHeight;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(image, 0, 0);
    ctx.globalCompositeOperation = 'source-in';
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, c.width, c.height);
    bake(c, flash);
  }, { once: true });
  image.src = url;
  return { image, flash };
}

/** 화면 중앙에서 가장자리로 번지는 비네트를 기기 해상도 캔버스에 한 번 그려 둔다. stops는 [위치, 색] 목록. */
function bakeVignette(
  canvas: HTMLCanvasElement, target: HTMLCanvasElement,
  w: number, h: number, dpr: number, stops: ReadonlyArray<readonly [number, string]>,
): void {
  target.width = canvas.width; // 크기를 정하면 내용과 상태가 초기화된다
  target.height = canvas.height;
  const g = target.getContext('2d')!;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  const grad = g.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.35, w / 2, h / 2, Math.max(w, h) * 0.75);
  for (const [at, color] of stops) grad.addColorStop(at, color);
  g.fillStyle = grad;
  g.fillRect(0, 0, w, h);
}

// 투명 → 색(알파 A)의 그라디언트는 위치 t에서 배경 × (1 − A·t) + 색 × A·t² 이 된다(캔버스는 알파를 곱하지 않고 보간).
// 어두운 층(알파 t)과 빨강·파랑 층(알파 t², 가산 합성)을 한 번씩 구워 두면, 피격·저체력의 색과 세기는 globalAlpha만으로 정확히 재현된다.
const DARK_STOPS = [[0, 'rgba(0,0,0,0)'], [1, '#000']] as const;
const RED_STOPS = Array.from({ length: 17 }, (_, i) => [i / 16, `rgba(255,0,0,${(i / 16) ** 2})`] as const);
const BLUE_STOPS = Array.from({ length: 17 }, (_, i) => [i / 16, `rgba(0,0,255,${(i / 16) ** 2})`] as const);

function drawSprite(
  ctx: CanvasRenderingContext2D, image: CanvasImageSource,
  x: number, y: number, ux: number, uy: number, size: number, pivotX = 0.5,
): void {
  ctx.save();
  ctx.transform(ux, uy, -uy, ux, x, y);
  ctx.drawImage(image, -size * pivotX, -size / 2, size, size);
  ctx.restore();
}

function drawPlayerFlame(
  ctx: CanvasRenderingContext2D, image: HTMLImageElement,
  x: number, y: number, ux: number, uy: number, time: number,
): void {
  const size = PLAYER_SPRITE_SIZE;
  const width = image.naturalWidth;
  const height = image.naturalHeight;
  const split = Math.round(width * 0.44);
  const tailWidth = size * split / width;
  const joint = tailWidth - size * PLAYER_SPRITE_PIVOT;

  ctx.save();
  ctx.transform(ux, uy, -uy, ux, x, y);
  ctx.fillStyle = '#ffba58';
  for (let i = 0; i < 4; i++) {
    const age = (time * 2.6 + i * 0.25) % 1;
    const radius = 1.5 - age;
    ctx.globalAlpha = 0.8 * (1 - age);
    ctx.beginPath();
    ctx.arc(-24 - age * (24 + i * 3), (i - 1.5) * (5 + age * 6), radius, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  // 코어 앞쪽을 고정하고 이음새 뒤로 꼬리만 늘리거나 휘게 한다.
  ctx.save();
  const stretch = 1 + 0.17 * Math.sin(time * 18) + 0.07 * Math.sin(time * 29);
  ctx.transform(stretch, 0.14 * Math.sin(time * 15), 0, 1, joint, 0);
  ctx.drawImage(image, 0, 0, split + 1, height, -tailWidth, -size / 2, tailWidth + size / width, size);
  ctx.restore();
  ctx.drawImage(image, split, 0, width - split, height, joint, -size / 2, size - tailWidth, size);
  ctx.restore();
}

export interface DrawOptions {
  alpha: number; // 틱 사이 보간 계수 0~1
  time: number; // 초 단위 실제 시간 (애니메이션용)
  showPlayer: boolean;
}

export class Renderer {
  private ctx: CanvasRenderingContext2D;
  private canvas: HTMLCanvasElement;
  private w = 0;
  private h = 0;
  private dpr = 1;
  private zoom = 1;
  private glows = KIND_COLOR.map((c) => glowSprite(c));
  private glowPlayer = glowSprite('#ffb347', 128);
  private glowHostile = glowSprite('#ff3355');
  private glowBlade = glowSprite('#7fe3ff');
  private glowGem = glowSprite('#5df2c0', 32);
  private glowElite = glowSprite(ELITE_COLOR, 128);
  private glowLance = glowSprite('#ffd23f');
  private glowBolt = glowSprite('#38cfff');
  private playerSprite = loadSprite(playerUrl);
  private reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  private enemySprites = [
    { ...loadSprite(chaserUrl), scale: 2.5, pivot: 0.415 },
    { ...loadSprite(runnerUrl), scale: 3.6, pivot: 0.35 },
    { ...loadSprite(tankUrl), scale: 2.5, pivot: 0.5 },
    { ...loadSprite(shooterUrl), scale: 2.5, pivot: 0.43 },
    { ...loadSprite(bossUrl), scale: 2.2, pivot: 0.4 },
    { ...loadSprite(bomberUrl), scale: 2.5, pivot: 0.5 },
  ];
  private floor: HTMLImageElement | null = null; // 디코드를 마친 바닥 타일
  // 화면 크기·DPR이 바뀔 때만 다시 굽는 비네트 층. 빨강·파랑 층은 처음 필요할 때 굽는다.
  private vignette = document.createElement('canvas');
  private vignetteRed = document.createElement('canvas');
  private vignetteBlue = document.createElement('canvas');
  private vignetteStale = true;
  private vignetteRedStale = true;
  private vignetteBlueStale = true;
  // 이번 프레임에 화면 안에 있는 적: 배열 번호, 보간 좌표, 종류×2+피격 여부
  private seen = new Int32Array(MAX_ENEMIES);
  private seenX = new Float64Array(MAX_ENEMIES);
  private seenY = new Float64Array(MAX_ENEMIES);
  private seenKey = new Uint8Array(MAX_ENEMIES);
  private abyssGrad: CanvasGradient | null = null;
  private abyssH = 0;
  private mote = createMote();
  private blades: number[] = [];
  drawn = 0; // 마지막 프레임에 실제로 그린 적 수 (디버그 표시용)

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false })!;
    const floor = new Image();
    floor.src = floorUrl;
    floor.decode().then(() => { this.floor = floor; }, () => {}); // 실패하면 단색 바닥
    // GPU가 컨텍스트를 잃으면 캐시 캔버스가 비므로 다시 굽는다
    this.vignette.addEventListener('contextrestored', () => { this.vignetteStale = true; });
    this.vignetteRed.addEventListener('contextrestored', () => { this.vignetteRedStale = true; });
    this.vignetteBlue.addEventListener('contextrestored', () => { this.vignetteBlueStale = true; });
    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  resize(): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = window.innerWidth;
    const h = window.innerHeight;
    const cw = Math.round(w * dpr);
    const ch = Math.round(h * dpr);
    if (w === this.w && h === this.h && dpr === this.dpr && this.canvas.width === cw && this.canvas.height === ch) return;
    this.dpr = dpr;
    this.w = w;
    this.h = h;
    this.canvas.width = cw;
    this.canvas.height = ch;
    this.vignetteStale = this.vignetteRedStale = this.vignetteBlueStale = true;
    // 화면 비율이 달라도 보이는 월드 범위가 1200x700(세로 화면은 700x1200)을 넘지 않게 한다.
    // 대각선 절반이 스폰 링 반지름(720)보다 짧아서 적이 화면 안에서 생겨나 보이지 않는다.
    this.zoom = w >= h ? Math.max(w / 1200, h / 700) : Math.max(w / 700, h / 1200);
  }

  /** 연쇄 번개: 번짐 → 줄기 → 심 순서로 긋고, 시작점과 접점(`contacts`)에 표시를 남긴다. */
  private drawBolts(fx: Fx): void {
    if (!fx.bolts.length) return;
    const ctx = this.ctx;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (let j = 0; j < fx.bolts.length; j++) {
      const b = fx.bolts[j];
      const style = b.evo ? BOLT_STYLE.evo : BOLT_STYLE.base;
      const alpha = boltAlpha(b);
      const { path, forks, pts, contacts } = b;
      const w = style.width;
      const n = style.node;

      ctx.beginPath();
      ctx.moveTo(path[0], path[1]);
      for (let i = 2; i < path.length; i += 2) ctx.lineTo(path[i], path[i + 1]);
      for (let i = 0; i < forks.length; i += 6) {
        ctx.moveTo(forks[i], forks[i + 1]);
        ctx.lineTo(forks[i + 2], forks[i + 3]);
        ctx.lineTo(forks[i + 4], forks[i + 5]);
      }
      ctx.globalCompositeOperation = 'lighter';
      ctx.strokeStyle = style.halo;
      ctx.globalAlpha = 0.24 * alpha;
      ctx.lineWidth = 10 * w;
      ctx.stroke();
      ctx.globalCompositeOperation = 'source-over';
      ctx.strokeStyle = style.mid;
      ctx.globalAlpha = 0.85 * alpha;
      ctx.lineWidth = 3.6 * w;
      ctx.stroke();
      ctx.strokeStyle = style.core;
      ctx.globalAlpha = alpha;
      ctx.lineWidth = 1.4 * w;
      ctx.stroke();

      // 대상의 국소 광원
      const glow = (b.evo ? this.glowLance : this.glowBolt).source!;
      const size = n * 8;
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = 0.7 * alpha;
      for (let c = 0; c < contacts.length; c++) {
        const i = contacts[c];
        ctx.drawImage(glow, pts[i] - size / 2, pts[i + 1] - size / 2, size, size);
      }
      ctx.globalCompositeOperation = 'source-over';

      // 접점마다 한 번 퍼지는 고리, 시작점은 큰 빈 고리로 구분한다
      const ring = n * (1.2 + (1 - b.life / b.max));
      ctx.beginPath();
      for (let c = 0; c < contacts.length; c++) {
        const i = contacts[c];
        ctx.moveTo(pts[i] + ring, pts[i + 1]);
        ctx.arc(pts[i], pts[i + 1], ring, 0, Math.PI * 2);
      }
      ctx.moveTo(pts[0] + n * 3.2, pts[1]);
      ctx.arc(pts[0], pts[1], n * 3.2, 0, Math.PI * 2);
      ctx.strokeStyle = style.mid;
      ctx.globalAlpha = 0.9 * alpha;
      ctx.lineWidth = 1.6 * w;
      ctx.stroke();

      // 접점: 기본은 원, 진화는 네 갈래 별
      ctx.beginPath();
      for (let c = 0; c < contacts.length; c++) {
        const i = contacts[c];
        const x = pts[i];
        const y = pts[i + 1];
        if (b.evo) {
          const r = n * 1.4;
          ctx.moveTo(x, y - r);
          ctx.quadraticCurveTo(x, y, x + r, y);
          ctx.quadraticCurveTo(x, y, x, y + r);
          ctx.quadraticCurveTo(x, y, x - r, y);
          ctx.quadraticCurveTo(x, y, x, y - r);
        } else {
          ctx.moveTo(x + n * 0.65, y);
          ctx.arc(x, y, n * 0.65, 0, Math.PI * 2);
        }
      }
      ctx.fillStyle = style.core;
      ctx.globalAlpha = alpha;
      ctx.fill();
    }
    ctx.restore();
  }

  /** 경기장 밖 배경과 바닥 타일. 불투명한 바닥에 가려질 배경은 칠하지 않는다. 변환은 바뀐 채로 남는다. */
  private drawGround(tx: number, ty: number, scale: number): void {
    const ctx = this.ctx;
    const cw = this.canvas.width;
    const ch = this.canvas.height;
    const right = tx + ARENA * scale;
    const bottom = ty + ARENA * scale;

    if (tx > 0 || ty > 0 || right < cw || bottom < ch) {
      let bg = this.abyssGrad;
      if (!bg || this.abyssH !== ch) {
        bg = ctx.createLinearGradient(0, 0, 0, ch);
        bg.addColorStop(0, '#03040a');
        bg.addColorStop(1, '#080a18');
        this.abyssGrad = bg;
        this.abyssH = ch;
      }
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = bg;
      // 바닥 밖으로 드러난 띠만 칠한다(경계 픽셀이 비지 않게 1px 겹친다)
      if (tx > 0) ctx.fillRect(0, 0, Math.ceil(tx) + 1, ch);
      if (ty > 0) ctx.fillRect(0, 0, cw, Math.ceil(ty) + 1);
      if (right < cw) ctx.fillRect(Math.floor(right) - 1, 0, cw - Math.floor(right) + 1, ch);
      if (bottom < ch) ctx.fillRect(0, Math.floor(bottom) - 1, cw, ch - Math.floor(bottom) + 1);

      // 바깥 보라빛 오라 (프레임 바깥쪽으로 번지는 층). 안쪽 절반은 바닥이 덮는다.
      ctx.setTransform(scale, 0, 0, scale, tx, ty);
      ctx.strokeStyle = '#6e46e6';
      for (let i = 0; i < 4; i++) {
        const wdt = 20 + i * 36;
        ctx.globalAlpha = 0.05 - i * 0.01;
        ctx.lineWidth = wdt * 2;
        ctx.strokeRect(0, 0, ARENA, ARENA);
      }
      ctx.globalAlpha = 1;
    }

    const floor = this.floor;
    if (!floor || !floor.naturalWidth) {
      ctx.setTransform(scale, 0, 0, scale, tx, ty);
      ctx.fillStyle = '#0a0c16';
      ctx.fillRect(0, 0, ARENA, ARENA);
      return;
    }
    // 패턴 채우기는 화면 전체를 반복 셰이더로 칠해 모바일에서 비싸다. 보이는 타일만 그린다.
    // 타일 경계를 기기 픽셀에 맞춰야 이음새가 생기지 않는다.
    const tile = floor.naturalWidth;
    const step = tile * scale;
    const last = Math.ceil(ARENA / tile) - 1;
    const i1 = Math.min(last, Math.floor((cw - tx) / step));
    const j1 = Math.min(last, Math.floor((ch - ty) / step));
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.imageSmoothingEnabled = false;
    for (let j = Math.max(0, Math.floor(-ty / step)); j <= j1; j++) {
      const sh = Math.min(tile, ARENA - j * tile);
      const y = Math.round(ty + j * step);
      const h = Math.round(ty + (j * tile + sh) * scale) - y;
      for (let i = Math.max(0, Math.floor(-tx / step)); i <= i1; i++) {
        const sw = Math.min(tile, ARENA - i * tile);
        const x = Math.round(tx + i * step);
        ctx.drawImage(floor, 0, 0, sw, sh, x, y, Math.round(tx + (i * tile + sw) * scale) - x, h);
      }
    }
    ctx.imageSmoothingEnabled = true;
  }

  /** 비네트 + 피격/저체력 붉은 테두리. red는 0(평상시)~1. 변환은 단위 행렬로 남는다. */
  private drawVignette(red: number): void {
    if (!this.canvas.width || !this.canvas.height) return;
    const ctx = this.ctx;
    if (this.vignetteStale) {
      bakeVignette(this.canvas, this.vignette, this.w, this.h, this.dpr, DARK_STOPS);
      this.vignetteStale = false;
    }
    const alpha = red > 0 ? 0.55 + red * 0.3 : 0.55;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = alpha;
    ctx.drawImage(this.vignette, 0, 0);
    if (red > 0) {
      if (this.vignetteRedStale) {
        bakeVignette(this.canvas, this.vignetteRed, this.w, this.h, this.dpr, RED_STOPS);
        this.vignetteRedStale = false;
      }
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = (Math.round(120 + 135 * red) / 255) * alpha;
      ctx.drawImage(this.vignetteRed, 0, 0);
      const blue = Math.round(30 * red);
      if (blue > 0) {
        if (this.vignetteBlueStale) {
          bakeVignette(this.canvas, this.vignetteBlue, this.w, this.h, this.dpr, BLUE_STOPS);
          this.vignetteBlueStale = false;
        }
        ctx.globalAlpha = (blue / 255) * alpha;
        ctx.drawImage(this.vignetteBlue, 0, 0);
      }
      ctx.globalCompositeOperation = 'source-over';
    }
    ctx.globalAlpha = 1;
  }

  private drawArenaMarks(vx0: number, vx1: number, vy0: number, vy1: number, time: number): void {
    const ctx = this.ctx;
    ctx.beginPath();
    const gx0 = Math.max(0, Math.floor(vx0 / 80) * 80);
    const gy0 = Math.max(0, Math.floor(vy0 / 80) * 80);
    for (let x = gx0; x <= Math.min(ARENA, vx1); x += 80) {
      ctx.moveTo(x, Math.max(0, vy0));
      ctx.lineTo(x, Math.min(ARENA, vy1));
    }
    for (let y = gy0; y <= Math.min(ARENA, vy1); y += 80) {
      ctx.moveTo(Math.max(0, vx0), y);
      ctx.lineTo(Math.min(ARENA, vx1), y);
    }
    ctx.strokeStyle = 'rgba(120,145,255,0.045)';
    ctx.lineWidth = 1;
    ctx.stroke();

    // 중앙 동심 링 + 방위 눈금
    const C = ARENA / 2;
    ctx.strokeStyle = '#8296ff';
    ctx.lineWidth = 2;
    for (let i = 0; i < 4; i++) {
      const r = 160 + i * 190;
      ctx.globalAlpha = 0.14 - i * 0.02;
      ctx.beginPath();
      ctx.arc(C, C, r, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    ctx.strokeStyle = 'rgba(150,165,255,0.12)';
    ctx.beginPath();
    for (let k = 0; k < 4; k++) {
      const dx = k === 0 ? 1 : k === 2 ? -1 : 0;
      const dy = k === 1 ? 1 : k === 3 ? -1 : 0;
      ctx.moveTo(C + dx * 130, C + dy * 130);
      ctx.lineTo(C + dx * 190, C + dy * 190);
    }
    ctx.stroke();

    // 사분면 마커
    ctx.strokeStyle = 'rgba(150,165,255,0.07)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let mx = 480; mx <= 1920; mx += 1440) {
      for (let my = 480; my <= 1920; my += 1440) {
        ctx.moveTo(mx - 28, my);
        ctx.lineTo(mx + 28, my);
        ctx.moveTo(mx, my - 28);
        ctx.lineTo(mx, my + 28);
        ctx.moveTo(mx + 14, my);
        ctx.arc(mx, my, 14, 0, Math.PI * 2);
      }
    }
    ctx.stroke();

    // 떠다니는 먼지 입자
    const reduced = this.reducedMotion.matches;
    ctx.fillStyle = '#9aa8ff';
    for (let i = 0; i < MOTE_COUNT; i++) {
      const m = computeMote(i, time, ARENA, reduced, this.mote);
      if (m.x < vx0 || m.x > vx1 || m.y < vy0 || m.y > vy1) continue;
      ctx.globalAlpha = m.alpha;
      ctx.beginPath();
      ctx.arc(m.x, m.y, m.radius, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    ctx.strokeStyle = '#5468ff';
    ctx.lineWidth = 4;
    ctx.strokeRect(0, 0, ARENA, ARENA);
  }

  private drawTelegraphs(
    enemies: SimState['enemies'], vx0: number, vx1: number, vy0: number, vy1: number, a: number, time: number,
  ): void {
    const ctx = this.ctx;
    for (let i = 0; i < enemies.length; i++) {
      const e = enemies[i];
      if (e.x < vx0 - 200 || e.x > vx1 + 200 || e.y < vy0 - 200 || e.y > vy1 + 200) continue;
      const x = e.px + (e.x - e.px) * a;
      const y = e.py + (e.y - e.py) * a;
      if (e.kind === Kind.Bomber && e.mode === 1) {
        // 도화선: 폭발 범위를 채워 가며, 끝에 가까울수록 빠르게 깜빡인다
        const t = 1 - e.timer / BOMBER.fuse;
        const blink = Math.sin(time * (10 + t * 30)) > 0 ? 1 : 0.6;
        ctx.beginPath();
        ctx.arc(x, y, BOMBER.radius, 0, Math.PI * 2);
        // 색은 고정하고 투명도만 globalAlpha로 바꿔 문자열 생성을 피한다
        ctx.fillStyle = '#ff5a28';
        ctx.globalAlpha = (0.08 + t * 0.22) * blink;
        ctx.fill();
        ctx.strokeStyle = '#ff783c';
        ctx.globalAlpha = 0.5 + t * 0.5;
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.globalAlpha = 1;
        ctx.beginPath();
        ctx.arc(x, y, BOMBER.radius * t, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(255,140,60,0.18)';
        ctx.fill();
      } else if (e.kind === Kind.Boss && e.mode === 1) {
        // 돌진 예고선: 조준이 고정되면 진하게 바뀐다
        const locked = e.timer <= BOSS_CHARGE.lock;
        const len = BOSS_CHARGE.speed * BOSS_CHARGE.dash * (1 / 60);
        ctx.save();
        ctx.translate(x, y);
        ctx.transform(e.ax, e.ay, -e.ay, e.ax, 0, 0);
        ctx.fillStyle = locked ? '#ff3c78' : '#ff50c8';
        ctx.globalAlpha = locked ? 0.32 : 0.1 + 0.08 * Math.sin(time * 20);
        ctx.fillRect(0, -e.r, len, e.r * 2);
        ctx.restore();
      }
    }
  }

  private drawGlowLayer(
    s: SimState, fx: Fx, o: DrawOptions,
    vx0: number, vx1: number, vy0: number, vy1: number, a: number,
    px: number, py: number, count: number,
    bladeCount: number, radius: number, tempest: boolean,
  ): void {
    const ctx = this.ctx;
    ctx.globalCompositeOperation = 'lighter';

    const gems = s.gems;
    const glowGem = this.glowGem.source!;
    for (let i = 0; i < gems.length; i++) {
      const g = gems[i];
      if (g.x < vx0 || g.x > vx1 || g.y < vy0 || g.y > vy1) continue;
      const x = g.px + (g.x - g.px) * a;
      const y = g.py + (g.y - g.py) * a;
      const sz = g.value >= 3 ? 26 : 18;
      ctx.drawImage(glowGem, x - sz / 2, y - sz / 2, sz, sz);
    }

    const { seen, seenX, seenY } = this;
    const enemies = s.enemies;
    const glowElite = this.glowElite.source!;
    for (let n = 0; n < count; n++) {
      const e = enemies[seen[n]];
      const x = seenX[n];
      const y = seenY[n];
      const sz = e.r * 4.6;
      ctx.drawImage(this.glows[e.kind].source!, x - sz / 2, y - sz / 2, sz, sz);
      if (e.elite) {
        const es = e.r * (5.5 + 0.6 * Math.sin(o.time * 5));
        ctx.drawImage(glowElite, x - es / 2, y - es / 2, es, es);
      }
    }

    // 보물 상자
    const chests = s.chests;
    for (let i = 0; i < chests.length; i++) {
      const c = chests[i];
      const sz = 70 + 10 * Math.sin(o.time * 4);
      ctx.drawImage(glowElite, c.x - sz / 2, c.y - sz / 2, sz, sz);
    }

    // 플레이어 탄환: 진행 방향 반대로 꼬리를 그린다 (태양창은 빛을 두른다)
    const lance = s.levels[Up.SunLance] > 0;
    const bullets = s.bullets;
    if (lance) {
      const glowLance = this.glowLance.source!;
      for (let i = 0; i < bullets.length; i++) {
        const b = bullets[i];
        if (b.hostile) continue;
        const x = b.px + (b.x - b.px) * a;
        const y = b.py + (b.y - b.py) * a;
        ctx.drawImage(glowLance, x - 16, y - 16, 32, 32);
      }
    }
    ctx.beginPath();
    for (let i = 0; i < bullets.length; i++) {
      const b = bullets[i];
      if (b.hostile) continue;
      const x = b.px + (b.x - b.px) * a;
      const y = b.py + (b.y - b.py) * a;
      ctx.moveTo(x - b.vx * 0.035, y - b.vy * 0.035);
      ctx.lineTo(x, y);
    }
    ctx.strokeStyle = lance ? '#fff3b0' : '#ffd27a';
    ctx.lineWidth = lance ? 5 : 3.5;
    ctx.lineCap = 'round';
    ctx.stroke();

    const glowHostile = this.glowHostile.source!;
    for (let i = 0; i < bullets.length; i++) {
      const b = bullets[i];
      if (!b.hostile || b.x < vx0 || b.x > vx1 || b.y < vy0 || b.y > vy1) continue;
      const x = b.px + (b.x - b.px) * a;
      const y = b.py + (b.y - b.py) * a;
      ctx.drawImage(glowHostile, x - 14, y - 14, 28, 28);
    }

    // 공전 칼날
    if (bladeCount > 0 && o.showPlayer) {
      ctx.beginPath();
      ctx.arc(px, py, radius, 0, Math.PI * 2);
      ctx.strokeStyle = tempest ? 'rgba(79,217,255,0.28)' : 'rgba(127,227,255,0.10)';
      ctx.lineWidth = 2;
      ctx.stroke();
      const glowBlade = this.glowBlade.source!;
      for (let i = 0; i < bladeCount; i++) {
        const bx = px + this.blades[i * 2] * radius;
        const by = py + this.blades[i * 2 + 1] * radius;
        ctx.drawImage(glowBlade, bx - 30, by - 30, 60, 60);
      }
    }

    for (let i = 0; i < fx.rings.length; i++) {
      const r = fx.rings[i];
      const t = 1 - r.life / r.max;
      ctx.beginPath();
      ctx.arc(r.x, r.y, r.r * (0.25 + 0.75 * t), 0, Math.PI * 2);
      ctx.globalAlpha = 1 - t;
      ctx.strokeStyle = r.color;
      ctx.lineWidth = 10 * (1 - t) + 2;
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    let lastColor = '';
    for (let i = 0; i < fx.particles.length; i++) {
      const q = fx.particles[i];
      ctx.globalAlpha = q.life / q.max;
      if (q.color !== lastColor) {
        ctx.fillStyle = q.color;
        lastColor = q.color;
      }
      ctx.fillRect(q.x - q.size / 2, q.y - q.size / 2, q.size, q.size);
    }
    ctx.globalAlpha = 1;

    if (o.showPlayer) {
      const gs = s.player.dashT > 0 ? 150 : 110;
      ctx.drawImage(this.glowPlayer.source!, px - gs / 2, py - gs / 2, gs, gs);
    }
  }

  private drawEnemiesAndDecor(
    enemies: SimState['enemies'], px: number, py: number, time: number,
    count: number, seenMask: number, tx: number, ty: number, scale: number,
  ): void {
    const ctx = this.ctx;
    const { seen, seenX, seenY, seenKey } = this;
    const spin = time * 0.8;
    const spinCos = Math.cos(spin);
    const spinSin = Math.sin(spin);
    let spriteTransformDirty = false;

    // 도형으로 그리는 적은 종류별 한 경로에 모은다.
    for (let kind = 0; kind < SHAPES.length; kind++) {
      const shape = SHAPES[kind];
      const sprite = this.enemySprites[kind];
      for (let pass = 0; pass < 2; pass++) {
        const key = kind * 2 + pass;
        if (!(seenMask & (1 << key))) continue;

        if (sprite.flash.source) {
          const image = pass === 1 ? sprite.flash.source : sprite.image;
          const spriteScale = sprite.scale;
          const pivot = sprite.pivot;
          spriteTransformDirty = true;
          for (let n = 0; n < count; n++) {
            if (seenKey[n] !== key) continue;
            const e = enemies[seen[n]];
            const x = seenX[n];
            const y = seenY[n];
            let ux = 1;
            let uy = 0;
            if (kind === Kind.Boss) {
              ux = e.mode === 0 ? spinCos : e.ax;
              uy = e.mode === 0 ? spinSin : e.ay;
            } else if (kind !== Kind.Tank) {
              const dx = px - x;
              const dy = py - y;
              const d = Math.sqrt(dx * dx + dy * dy); // Math.hypot은 호출마다 할당한다
              if (d > 0) {
                ux = dx / d;
                uy = dy / d;
              }
            }
            const a1 = scale * ux;
            const b1 = scale * uy;
            ctx.setTransform(a1, b1, -b1, a1, tx + scale * x, ty + scale * y);
            const size = e.r * spriteScale;
            // 비대칭 스프라이트의 코어가 충돌 중심에 놓이도록 보정한다.
            ctx.drawImage(image, -size * pivot, -size * 0.5, size, size);
          }
          continue;
        }

        if (spriteTransformDirty) {
          ctx.setTransform(scale, 0, 0, scale, tx, ty);
          spriteTransformDirty = false;
        }
        ctx.beginPath();
        for (let n = 0; n < count; n++) {
          if (seenKey[n] !== key) continue;
          const e = enemies[seen[n]];
          const x = seenX[n];
          const y = seenY[n];
          let ux = 1;
          let uy = 0;
          if (kind === Kind.Boss) {
            ux = e.mode === 0 ? spinCos : e.ax;
            uy = e.mode === 0 ? spinSin : e.ay;
          } else if (kind !== Kind.Tank) {
            const dx = px - x;
            const dy = py - y;
            const d = Math.sqrt(dx * dx + dy * dy);
            if (d > 0) {
              ux = dx / d;
              uy = dy / d;
            }
          }
          const r = e.r;
          for (let i = 0; i < shape.length; i += 2) {
            const lx = shape[i] * r;
            const ly = shape[i + 1] * r;
            const wx = x + lx * ux - ly * uy;
            const wy = y + lx * uy + ly * ux;
            if (i === 0) ctx.moveTo(wx, wy);
            else ctx.lineTo(wx, wy);
          }
          ctx.closePath();
        }
        if (pass === 1) {
          ctx.fillStyle = '#ffffff';
          ctx.fill();
        } else {
          ctx.fillStyle = KIND_FILL[kind];
          ctx.fill();
          ctx.strokeStyle = KIND_COLOR[kind];
          ctx.lineWidth = kind === Kind.Boss ? 4 : 2;
          ctx.lineJoin = 'round';
          ctx.stroke();
        }
      }
    }

    if (spriteTransformDirty) {
      ctx.setTransform(scale, 0, 0, scale, tx, ty);
    }

    // 엘리트 금테, 마비 표시, 체력이 깎인 탱크·엘리트의 체력 바
    for (let n = 0; n < count; n++) {
      const e = enemies[seen[n]];
      const x = seenX[n];
      const y = seenY[n];
      if (e.elite) {
        ctx.beginPath();
        ctx.arc(x, y, e.r + 6, 0, Math.PI * 2);
        ctx.strokeStyle = ELITE_COLOR;
        ctx.lineWidth = 3;
        ctx.stroke();
      }
      if (e.stun > 0) {
        ctx.beginPath();
        ctx.arc(x, y, e.r + 3, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(255,247,176,0.85)';
        ctx.lineWidth = 1.5;
        ctx.setLineDash(STUN_DASH);
        ctx.stroke();
        ctx.setLineDash(NO_DASH);
      }
      if (e.kind !== Kind.Tank || e.hp >= e.maxHp) continue;
      const w = e.elite ? 60 : 36;
      ctx.fillStyle = 'rgba(0,0,0,0.6)';
      ctx.fillRect(x - w / 2, y - e.r - 12, w, e.elite ? 6 : 4);
      ctx.fillStyle = e.elite ? ELITE_COLOR : KIND_COLOR[Kind.Tank];
      ctx.fillRect(x - w / 2, y - e.r - 12, w * Math.max(0, e.hp / e.maxHp), e.elite ? 6 : 4);
    }
  }

  private drawForeground(
    s: SimState, fx: Fx, o: DrawOptions,
    vx0: number, vx1: number, vy0: number, vy1: number, a: number,
    px: number, py: number, bladeCount: number, radius: number, tempest: boolean,
  ): void {
    const ctx = this.ctx;
    const chests = s.chests;
    for (let i = 0; i < chests.length; i++) {
      const c = chests[i];
      const bob = Math.sin(o.time * 4) * 2;
      ctx.fillStyle = '#5a3b10';
      ctx.fillRect(c.x - 12, c.y - 9 + bob, 24, 18);
      ctx.strokeStyle = ELITE_COLOR;
      ctx.lineWidth = 2.5;
      ctx.strokeRect(c.x - 12, c.y - 9 + bob, 24, 18);
      ctx.fillStyle = ELITE_COLOR;
      ctx.fillRect(c.x - 12, c.y - 2 + bob, 24, 3);
      ctx.fillRect(c.x - 2.5, c.y - 4 + bob, 5, 7);
    }

    const bullets = s.bullets;
    ctx.beginPath();
    for (let i = 0; i < bullets.length; i++) {
      const b = bullets[i];
      if (!b.hostile || b.x < vx0 || b.x > vx1 || b.y < vy0 || b.y > vy1) continue;
      const x = b.px + (b.x - b.px) * a;
      const y = b.py + (b.y - b.py) * a;
      ctx.moveTo(x + 4.5, y);
      ctx.arc(x, y, 4.5, 0, Math.PI * 2);
    }
    ctx.fillStyle = '#ffd0d8';
    ctx.fill();

    if (bladeCount > 0 && o.showPlayer) {
      ctx.beginPath();
      for (let i = 0; i < bladeCount; i++) {
        const bx = px + this.blades[i * 2] * radius;
        const by = py + this.blades[i * 2 + 1] * radius;
        ctx.moveTo(bx + 7, by);
        ctx.arc(bx, by, 7, 0, Math.PI * 2);
      }
      ctx.fillStyle = tempest ? '#b8f3ff' : '#e8fbff';
      ctx.fill();
    }

    const p = s.player;
    if (o.showPlayer) {
      // 피격 무적 중에는 깜빡인다
      const blink = p.iframes > 0 && Math.floor(o.time * 20) % 2 === 0;
      const flash = this.playerSprite.flash.source;
      if (!blink && flash) {
        const image = p.dashT > 0 ? flash : this.playerSprite.image;
        if (p.dashT > 0 || this.reducedMotion.matches) {
          drawSprite(ctx, image, px, py, p.fx, p.fy, PLAYER_SPRITE_SIZE, PLAYER_SPRITE_PIVOT);
        } else {
          drawPlayerFlame(ctx, this.playerSprite.image, px, py, p.fx, p.fy, (s.tick + a) * DT);
        }
      } else if (!blink) {
        ctx.beginPath();
        ctx.arc(px, py, PLAYER_R, 0, Math.PI * 2);
        ctx.fillStyle = p.dashT > 0 ? '#ffffff' : '#fff1cf';
        ctx.fill();
        ctx.strokeStyle = '#ffb347';
        ctx.lineWidth = 3;
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(px + p.fx * 5, py + p.fy * 5, 3.5, 0, Math.PI * 2);
        ctx.fillStyle = '#ff7a1a';
        ctx.fill();
      }
    }

    if (fx.texts.length) {
      ctx.textAlign = 'center';
      let lastSize = -1;
      let lastColor = '';
      for (let i = 0; i < fx.texts.length; i++) {
        const t = fx.texts[i];
        ctx.globalAlpha = Math.min(1, t.life * 3);
        if (t.size !== lastSize) {
          ctx.font = fontFor(t.size);
          lastSize = t.size;
        }
        if (t.color !== lastColor) {
          ctx.fillStyle = t.color;
          lastColor = t.color;
        }
        ctx.fillText(t.text, t.x, t.y);
      }
      ctx.globalAlpha = 1;
    }
  }

  private drawHudOverlay(
    s: SimState, fx: Fx, o: DrawOptions,
    px: number, py: number, halfW: number, halfH: number,
  ): void {
    const ctx = this.ctx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    // 화면 밖 보스 방향 표시
    const enemies = s.enemies;
    if (s.bossSpawned && o.showPlayer) {
      for (let i = 0; i < enemies.length; i++) {
        const e = enemies[i];
        if (e.kind !== Kind.Boss) continue;
        const dx = e.x - px;
        const dy = e.y - py;
        if (Math.abs(dx) < halfW - 20 && Math.abs(dy) < halfH - 20) break;
        const ang = Math.atan2(dy, dx);
        const k = Math.min((this.w / 2 - 36) / Math.abs(Math.cos(ang) || 1e-6), (this.h / 2 - 36) / Math.abs(Math.sin(ang) || 1e-6));
        ctx.save();
        ctx.translate(this.w / 2 + Math.cos(ang) * k, this.h / 2 + Math.sin(ang) * k);
        ctx.rotate(ang);
        ctx.beginPath();
        ctx.moveTo(14, 0);
        ctx.lineTo(-10, 10);
        ctx.lineTo(-10, -10);
        ctx.closePath();
        ctx.fillStyle = KIND_COLOR[Kind.Boss];
        ctx.fill();
        ctx.restore();
        break;
      }
    }

    const p = s.player;
    const lowHp = o.showPlayer && p.hp > 0 && p.hp < p.maxHp * 0.3 ? 0.25 + 0.12 * Math.sin(o.time * 6) : 0;
    this.drawVignette(Math.max(fx.hurt * 0.6, lowHp));

    if (fx.flash > 0) {
      ctx.fillStyle = '#fff';
      ctx.globalAlpha = fx.flash * 0.5;
      ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
      ctx.globalAlpha = 1;
    }
  }

  draw(s: SimState, fx: Fx, o: DrawOptions): void {
    if (Math.min(window.devicePixelRatio || 1, 2) !== this.dpr) this.resize();
    const ctx = this.ctx;
    const a = o.alpha;
    const p = s.player;
    const camX = p.px + (p.x - p.px) * a + (Math.random() - 0.5) * fx.shake;
    const camY = p.py + (p.y - p.py) * a + (Math.random() - 0.5) * fx.shake;
    const scale = this.zoom * this.dpr;
    const halfW = this.w / this.zoom / 2;
    const halfH = this.h / this.zoom / 2;
    const vx0 = camX - halfW - 60;
    const vx1 = camX + halfW + 60;
    const vy0 = camY - halfH - 60;
    const vy1 = camY + halfH + 60;

    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    const tx = (this.w / 2) * this.dpr - camX * scale;
    const ty = (this.h / 2) * this.dpr - camY * scale;
    this.drawGround(tx, ty, scale);
    ctx.setTransform(scale, 0, 0, scale, tx, ty);

    this.drawArenaMarks(vx0, vx1, vy0, vy1, o.time);
    const enemies = s.enemies;
    this.drawTelegraphs(enemies, vx0, vx1, vy0, vy1, a, o.time);

    // 화면 안의 적을 한 번만 골라 아래 레이어들이 함께 쓴다
    if (enemies.length > this.seen.length) {
      this.seen = new Int32Array(enemies.length * 2);
      this.seenX = new Float64Array(enemies.length * 2);
      this.seenY = new Float64Array(enemies.length * 2);
      this.seenKey = new Uint8Array(enemies.length * 2);
    }
    const { seen, seenX, seenY, seenKey } = this;
    let count = 0;
    let seenMask = 0;
    for (let i = 0; i < enemies.length; i++) {
      const e = enemies[i];
      if (e.x < vx0 || e.x > vx1 || e.y < vy0 || e.y > vy1) continue;
      seen[count] = i;
      seenX[count] = e.px + (e.x - e.px) * a;
      seenY[count] = e.py + (e.y - e.py) * a;
      const key = e.kind * 2 + (e.flash > 0 ? 1 : 0);
      seenKey[count] = key;
      seenMask |= 1 << key;
      count++;
    }
    this.drawn = count;

    const px = p.px + (p.x - p.px) * a;
    const py = p.py + (p.y - p.py) * a;
    const bladeCount = orbitBlades(s, this.blades);
    const radius = orbitRadius(s);
    const tempest = s.levels[Up.Tempest] > 0;

    this.drawGlowLayer(s, fx, o, vx0, vx1, vy0, vy1, a, px, py, count, bladeCount, radius, tempest);

    // ── 일반 합성 레이어: 선명한 외곽선 ──
    ctx.globalCompositeOperation = 'source-over';

    ctx.beginPath();
    const gems = s.gems;
    for (let i = 0; i < gems.length; i++) {
      const g = gems[i];
      if (g.x < vx0 || g.x > vx1 || g.y < vy0 || g.y > vy1) continue;
      const x = g.px + (g.x - g.px) * a;
      const y = g.py + (g.y - g.py) * a;
      const r = g.value >= 3 ? 6 : 4;
      ctx.moveTo(x, y - r);
      ctx.lineTo(x + r, y);
      ctx.lineTo(x, y + r);
      ctx.lineTo(x - r, y);
      ctx.closePath();
    }
    ctx.fillStyle = '#b9ffe9';
    ctx.fill();

    this.drawEnemiesAndDecor(enemies, px, py, o.time, count, seenMask, tx, ty, scale);
    // 적 위에 그려야 어느 대상에 꽂혔는지 보인다
    this.drawBolts(fx);
    this.drawForeground(s, fx, o, vx0, vx1, vy0, vy1, a, px, py, bladeCount, radius, tempest);
    this.drawHudOverlay(s, fx, o, px, py, halfW, halfH);
  }
}

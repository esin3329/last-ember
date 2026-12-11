import assert from 'node:assert/strict';
import test from 'node:test';
import { FramePacer } from '../src/framePacer.ts';

/** hz 화면에서 seconds초 동안 처리된 프레임의 elapsed 목록 */
function run(pacer: FramePacer, hz: number, idle: boolean, seconds = 2, from = 1000, jitter = 0): number[] {
  const out: number[] = [];
  for (let i = 0; i < hz * seconds; i++) {
    const elapsed = pacer.next(from + (i * 1000) / hz + (i % 2 ? jitter : -jitter), idle);
    if (elapsed !== null) out.push(elapsed);
  }
  return out;
}

const sum = (values: number[]): number => values.reduce((a, b) => a + b, 0);

test('idle frames average 30fps on any refresh rate and lose no time', () => {
  for (const hz of [50, 60, 75, 90, 120, 144, 240]) {
    const drawn = run(new FramePacer(), hz, true);
    assert.ok(Math.abs(drawn.length - 60) <= 1, `${hz}Hz drew ${drawn.length}`);
    assert.ok(Math.abs(sum(drawn) - 2000) < 40, `${hz}Hz advanced ${sum(drawn)}ms`);
  }
  assert.equal(run(new FramePacer(), 60, true, 2, 1000, 1).length, 60);
});

test('a display slower than 30fps draws every frame', () => {
  assert.equal(run(new FramePacer(), 24, true).length, 48);
});

test('full rate draws every frame', () => {
  const drawn = run(new FramePacer(), 144, false);
  assert.equal(drawn.length, 288);
  assert.ok(drawn.slice(1).every((ms) => Math.abs(ms - 1000 / 144) < 1e-6));
});

test('leaving an idle screen does not hand skipped time to the game', () => {
  const pacer = new FramePacer();
  assert.equal(pacer.next(1000, true), 0);
  assert.equal(pacer.next(1016, true), null);
  assert.equal(pacer.next(1032, false), 16);
});

test('a stopped loop resumes without a catch-up burst', () => {
  const pacer = new FramePacer();
  run(pacer, 60, false);
  pacer.reset();
  assert.equal(pacer.next(90_000, false), 0);
  assert.equal(pacer.next(90_016, false), 16);
  pacer.reset();
  assert.equal(pacer.next(200_000, true), 0);
});

test('redraw draws on the next frame once', () => {
  const pacer = new FramePacer();
  pacer.next(1000, true);
  pacer.redraw();
  assert.equal(pacer.next(1008, true), 8);
  assert.equal(pacer.next(1016, true), null);
});

test('early startup timestamp still paces idle frames at 30fps', () => {
  const pacer = new FramePacer();
  assert.equal(pacer.next(20, true), 0);
  assert.equal(pacer.next(20 + 1000 / 60, true), null);
  const third = pacer.next(20 + 2000 / 60, true);
  assert.ok(third !== null && Math.abs(third - 2000 / 60) < 1e-6);
});

test('rapid idle -> full -> idle transition draws immediately without stale deadline', () => {
  const pacer = new FramePacer();
  assert.equal(pacer.next(1000, true), 0);
  assert.equal(pacer.next(1008, false), 8);
  assert.equal(pacer.next(1016, true), 8);
  assert.equal(pacer.next(1032, true), null);
});

test('reset clears pending redraw flag and deadline', () => {
  const pacer = new FramePacer();
  assert.equal(pacer.next(1000, true), 0);
  pacer.redraw();
  pacer.reset();
  assert.equal(pacer.next(1008, true), 0);
  assert.equal(pacer.next(1016, true), null);
});

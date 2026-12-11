import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAX_ENEMIES } from '../../shared/sim.ts';
import { Fx, MAX_BOLT_LINKS, MAX_BOLTS, MAX_CHAIN_CONTACTS, MAX_LINK_SEGMENTS, boltAlpha } from '../src/fx.ts';

/** n번 도약하는 앵커 목록. 링크 길이는 넉넉히 길게 잡아 꺾임 상한에 닿게 한다. */
function anchors(n: number): number[] {
  const pts: number[] = [];
  for (let i = 0; i <= n; i++) pts.push(i * 400, (i % 2) * 90);
  return pts;
}

function passesThrough(path: number[], pts: number[]): boolean {
  let next = 0;
  for (let i = 0; i < path.length && next < pts.length; i += 2) {
    if (path[i] === pts[next] && path[i + 1] === pts[next + 1]) next += 2;
  }
  return next === pts.length && path.at(-2) === pts.at(-2) && path.at(-1) === pts.at(-1);
}

test('번개 경로는 시작점과 대상을 순서대로 정확히 지나고, 발사 뒤에는 변하지 않는다', () => {
  const fx = new Fx();
  const pts = anchors(4);
  fx.bolt(pts, false);
  const [bolt] = fx.bolts;
  assert.ok(passesThrough(bolt.path, pts));
  assert.ok(bolt.path.length > pts.length, '앵커 사이가 꺾여야 한다');
  const before = bolt.path.slice();
  pts[0] = 999; // 넘겨받은 배열을 바꿔도 영향이 없다
  fx.update(0.05);
  assert.deepEqual(bolt.path, before);
  assert.equal(bolt.pts[0], 0);
});

test('진화 번개만 곁가지를 갖는다', () => {
  const fx = new Fx();
  fx.bolt(anchors(3), false);
  fx.bolt(anchors(3), true);
  assert.equal(fx.bolts[0].forks.length, 0);
  assert.equal(fx.bolts[1].forks.length, 3 * 6);
});

test('발사 한 번의 도형 수와 동시에 남는 번개 수에 상한이 있다', () => {
  const fx = new Fx();
  assert.ok(MAX_BOLT_LINKS >= MAX_ENEMIES, '모든 적을 잇는 연쇄도 잘리지 않아야 한다');
  for (let i = 0; i < MAX_BOLTS + 5; i++) fx.bolt(anchors(MAX_ENEMIES + 10), true);
  assert.equal(fx.bolts.length, MAX_BOLTS);
  for (const b of fx.bolts) {
    assert.equal(b.pts.length, (MAX_BOLT_LINKS + 1) * 2);
    assert.ok(b.path.length <= (MAX_BOLT_LINKS * MAX_LINK_SEGMENTS + 1) * 2);
    assert.ok(b.forks.length <= MAX_BOLT_LINKS * 6);
  }
});

test('접점 효과는 상한이 있고, 선은 모든 대상을 계속 잇는다', () => {
  for (const links of [1, 2, 20, MAX_CHAIN_CONTACTS, MAX_CHAIN_CONTACTS + 1, 100, 250, MAX_ENEMIES]) {
    for (const evo of [false, true]) {
      const fx = new Fx();
      const pts = anchors(links);
      fx.bolt(pts, evo);
      const [bolt] = fx.bolts;
      assert.deepEqual(bolt.pts, pts);
      assert.ok(passesThrough(bolt.path, pts), `${links}: 모든 구간이 그려져야 한다`);

      const targets = bolt.contacts.map((i) => i / 2 - 1); // 0부터 센 대상 번호
      assert.equal(targets.length, Math.min(links, MAX_CHAIN_CONTACTS));
      assert.ok(targets.every((t, k) => Number.isInteger(t) && t >= 0 && t < links && (k === 0 || t > targets[k - 1])));
      // 앞쪽 8개는 빠짐없이, 마지막 대상까지, 간격은 고르게
      assert.deepEqual(targets.slice(0, Math.min(links, 8)), [0, 1, 2, 3, 4, 5, 6, 7].slice(0, links));
      assert.equal(targets.at(-1), links - 1);
      const gaps = targets.slice(8).map((t, k) => t - targets[k + 7]);
      if (gaps.length) assert.ok(Math.max(...gaps) - Math.min(...gaps) <= 1, `${links}: ${gaps}`);
    }
  }
});

test('접점 선택은 대상 수만으로 정해진다 (난수·좌표와 무관)', () => {
  const a = new Fx();
  const b = new Fx();
  a.bolt(anchors(250), false);
  b.bolt(anchors(250).map((v) => v + 17), true);
  assert.deepEqual(a.bolts[0].contacts, b.bolts[0].contacts);
});

test('대상이 없으면 번개를 만들지 않는다', () => {
  const fx = new Fx();
  fx.bolt([10, 10], true);
  assert.equal(fx.bolts.length, 0);
});

test('불투명도는 단조롭게 줄고 수명이 끝나면 사라진다', () => {
  for (const evo of [false, true]) {
    const fx = new Fx();
    fx.bolt(anchors(2), evo);
    let last = boltAlpha(fx.bolts[0]);
    assert.equal(last, 1);
    for (let i = 0; i < 60; i++) {
      fx.update(1 / 60);
      if (!fx.bolts.length) break;
      const alpha = boltAlpha(fx.bolts[0]);
      assert.ok(alpha <= last);
      last = alpha;
    }
    assert.equal(fx.bolts.length, 0);
    assert.ok(last < 0.1, `사라지기 직전에는 거의 투명해야 한다: ${last}`);
  }
});

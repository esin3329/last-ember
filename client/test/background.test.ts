import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { MOTE_COUNT, computeMote, createMote } from '../src/arenaBackdrop.ts';
import { ARENA } from '../../shared/defs.ts';

const runtime = new URL('../assets/environment/runtime/', import.meta.url);

test('arena floor is an opaque 512px WebP tile within the download budget', () => {
  const webp = readFileSync(new URL('arena-floor.webp', runtime));
  assert.ok(webp.length <= 40_000);
  assert.equal(webp.toString('ascii', 0, 4), 'RIFF');
  assert.equal(webp.toString('ascii', 8, 12), 'WEBP');
  // 단순 손실 형식(VP8)은 알파 채널을 담을 수 없다. 크기는 프레임 헤더의 14비트 값.
  assert.equal(webp.toString('ascii', 12, 16), 'VP8 ');
  assert.equal(webp.subarray(23, 26).toString('hex'), '9d012a');
  assert.equal(webp.readUInt16LE(26) & 0x3fff, 512);
  assert.equal(webp.readUInt16LE(28) & 0x3fff, 512);
});

test('menu key art is a wide 16:9 JPEG within the download budget', () => {
  const jpg = readFileSync(new URL('menu-bg.jpg', runtime));
  assert.ok(jpg.length <= 250_000);
  assert.equal(jpg.readUInt16BE(0), 0xffd8);
  assert.equal(jpg.readUInt16BE(jpg.length - 2), 0xffd9);
  // Walk length-prefixed segments until the baseline or progressive frame header.
  for (let offset = 2; offset + 9 < jpg.length;) {
    const marker = jpg.readUInt16BE(offset);
    if (marker === 0xffc0 || marker === 0xffc2) {
      const height = jpg.readUInt16BE(offset + 5);
      const width = jpg.readUInt16BE(offset + 7);
      assert.ok(width >= 1280);
      assert.equal(width * 9, height * 16);
      return;
    }
    assert.notEqual(marker, 0xffda, 'expected a frame header before scan data');
    const length = jpg.readUInt16BE(offset + 2);
    assert.ok(length >= 2);
    offset += 2 + length;
  }
  assert.fail('missing JPEG frame header');
});

test('motes reuse the output, drift deterministically and wrap inside the arena', () => {
  assert.equal(MOTE_COUNT, 32);
  const out = createMote();
  for (let i = 0; i < MOTE_COUNT; i++) {
    for (const time of [0, 1.25, 300, 86_400]) {
      assert.equal(computeMote(i, time, ARENA, false, out), out);
      assert.deepEqual(out, computeMote(i, time, ARENA, false, createMote()));
      assert.ok(out.x >= 0 && out.x < ARENA && out.y >= 0 && out.y < ARENA);
      assert.ok(out.alpha > 0 && out.alpha <= 1 && out.radius > 0);
    }
    const initial = computeMote(i, 0, ARENA, false, createMote());
    assert.notEqual(out.y, initial.y);
    const still = computeMote(i, 0, ARENA, true, createMote());
    assert.deepEqual(computeMote(i, 86_400, ARENA, true, out), still);
  }
});

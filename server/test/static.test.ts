import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { serveStatic } from '../src/static.ts';

test('빌드된 WebP 텍스처는 image/webp로 보낸다', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'ember-static-'));
  writeFileSync(join(root, 'floor.webp'), 'RIFF');
  const server = createServer(async (req, res) => {
    if (!(await serveStatic(root, req.url!, res))) res.writeHead(404).end();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.close();
    rmSync(root, { recursive: true, force: true });
  });
  const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/floor.webp`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'image/webp');
  assert.equal(await res.text(), 'RIFF');
});

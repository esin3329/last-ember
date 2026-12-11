// 최종 제출의 응답 유실·검증 중 재시도, 규칙 버전 거절과 서버 장애의 구분.

import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { issueRun, submitRun } from '../src/api.ts';

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

type Reply = [status: number, body: unknown] | 'network';

/** 요청 순서와 본문을 기록하며 미리 정한 응답을 반환한다. */
function fakeServer(replies: Reply[]): { path: string; body: unknown }[] {
  const calls: { path: string; body: unknown }[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ path: String(input), body: init?.body ? JSON.parse(String(init.body)) : undefined });
    const next = replies.shift();
    if (!next) throw new Error(`예상하지 못한 요청: ${String(input)}`);
    if (next === 'network') throw new TypeError('fetch failed');
    return new Response(JSON.stringify(next[1]), { status: next[0], headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
  return calls;
}

const payload = { name: '나', score: 100, checksum: 5, inputs: [4, 20] };
const ok = { ok: true, name: '나', score: 100, rank: 2 };

test('응답 유실 후에도 같은 전체 입력을 최종 제출로 다시 보낸다', async () => {
  const calls = fakeServer(['network', [200, ok]]);
  assert.deepEqual(await submitRun('run', payload), { ok: false, error: 'network' });
  assert.deepEqual(await submitRun('run', payload), ok);
  assert.deepEqual(calls, Array.from({ length: 2 }, () => ({ path: '/api/runs/run/submit', body: payload })));
});

test('검증 중이면 같은 본문으로 결과를 다시 요청한다', async () => {
  const calls = fakeServer([[409, { error: 'already_submitted' }], [200, ok]]);
  assert.deepEqual(await submitRun('run', payload), ok);
  assert.deepEqual(calls, Array.from({ length: 2 }, () => ({ path: '/api/runs/run/submit', body: payload })));
});

test('서버가 규칙 버전을 거절하면 랭킹 판 없이 outdated를 돌려준다', async () => {
  for (const reply of [[400, { error: 'unknown_version' }], [409, { error: 'version_mismatch' }]] as Reply[]) {
    fakeServer([reply]);
    assert.deepEqual(await issueRun(), { kind: 'outdated' });
  }
});

test('발급의 연결 실패·5xx·다른 거절은 버전 안내와 구별한다', async () => {
  for (const reply of ['network', [500, { error: 'internal' }], [502, {}], [403, { error: 'cross_site' }]] as Reply[]) {
    fakeServer([reply]);
    assert.deepEqual(await issueRun(), { kind: 'offline' });
  }
  fakeServer([[503, { error: 'server_busy', retryAfterMs: 1000 }]]);
  assert.deepEqual(await issueRun(), { kind: 'quota', error: 'server_busy', retryAfterMs: 1000 });
});

test('JSON이 아닌 오류 응답(프록시 오류 페이지)은 연결 실패로 본다', async () => {
  globalThis.fetch = (async () => new Response('<h1>Bad Gateway</h1>', { status: 502, headers: { 'Content-Type': 'text/html' } })) as typeof fetch;
  assert.deepEqual(await issueRun(), { kind: 'offline' });
  assert.deepEqual(await submitRun('run', payload), { ok: false, error: 'network' });
});

test('제출이 version_mismatch로 거절되면 다시 보내지 않고 연결 실패·5xx와 구별한다', async () => {
  const calls = fakeServer([[409, { error: 'version_mismatch' }]]);
  assert.deepEqual(await submitRun('run', payload), { ok: false, error: 'version_mismatch' });
  assert.equal(calls.length, 1);
  fakeServer([[500, { error: 'internal' }], 'network']);
  assert.deepEqual(await submitRun('run', payload), { ok: false, error: 'internal' });
  assert.deepEqual(await submitRun('run', payload), { ok: false, error: 'network' });
});

test('오류·성공 본문이 객체가 아니면(null·배열·원시값) 던지지 않고 연결 실패로 본다', async () => {
  for (const status of [200, 201, 502, 503]) {
    for (const body of [null, [], ['x'], 'oops', 7]) {
      fakeServer([[status, body]]);
      assert.deepEqual(await issueRun(), { kind: 'offline' }, `${status} ${JSON.stringify(body)}`);
      fakeServer([[status, body]]);
      assert.deepEqual(await submitRun('run', payload), { ok: false, error: 'network' });
    }
  }
});

test('JSON 헤더지만 본문이 깨진 502는 연결 실패로 본다', async () => {
  globalThis.fetch = (async () => new Response('not json', { status: 502, headers: { 'Content-Type': 'application/json' } })) as typeof fetch;
  assert.deepEqual(await issueRun(), { kind: 'offline' });
  assert.deepEqual(await submitRun('run', payload), { ok: false, error: 'network' });
});

test('error 문자열이 없는 503 객체와 모양이 틀린 발급 성공 본문은 quota·ok로 보지 않는다', async () => {
  for (const reply of [[503, {}], [503, { error: 5 }], [201, { runId: 'r' }]] as Reply[]) {
    fakeServer([reply]);
    assert.deepEqual(await issueRun(), { kind: 'offline' });
  }
  fakeServer([[429, { error: 'rate_limited' }]]);
  assert.deepEqual(await issueRun(), { kind: 'quota', error: 'rate_limited', retryAfterMs: 0 });
});
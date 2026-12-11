import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { createContext, runInContext } from 'node:vm';
import { pwa } from '../../scripts/vite-pwa.ts';
import { type UpdateState, Updater } from '../src/pwa.ts';

// ── 업데이트 버튼 ──

class FakeWorker extends EventTarget {
  state = 'installed';
  messages: unknown[] = [];
  postMessage(message: unknown): void {
    this.messages.push(message);
  }
  become(state: string): void {
    this.state = state;
    this.dispatchEvent(new Event('statechange'));
  }
}

class FakeRegistration extends EventTarget {
  installing: FakeWorker | null = null;
  waiting: FakeWorker | null = null;
  active: FakeWorker | null = null;
}

function setup({ controlled = true, waiting = false } = {}) {
  const view = { menu: true, reloads: 0, state: 'hidden' as UpdateState };
  const updater = new Updater(
    {
      canReload: () => view.menu,
      reload: () => view.reloads++,
      render: (state) => {
        view.state = state;
      },
    },
    controlled,
  );
  const reg = new FakeRegistration();
  if (controlled) reg.active = new FakeWorker();
  if (waiting) reg.waiting = new FakeWorker();
  const track = () => updater.track(reg as unknown as ServiceWorkerRegistration);
  return { updater, reg, view, track };
}

test('업데이트: 대기 중인 새 버전이 있으면 버튼을 띄우고, 눌러야 적용 후 새로고침한다', () => {
  const { updater, reg, view, track } = setup({ waiting: true });
  track();
  assert.equal(view.state, 'ready');
  assert.deepEqual(reg.waiting!.messages, []);
  updater.apply();
  assert.deepEqual(reg.waiting!.messages, [{ type: 'SKIP_WAITING' }]);
  assert.equal(view.state, 'applying');
  assert.equal(view.reloads, 0);
  updater.controllerChanged();
  assert.equal(view.reloads, 1);
});

test('업데이트: 열어 둔 동안 설치된 새 버전도 알린다', () => {
  const { reg, view, track } = setup();
  track();
  assert.equal(view.state, 'hidden');
  const next = new FakeWorker();
  next.state = 'installing';
  reg.installing = next;
  reg.dispatchEvent(new Event('updatefound'));
  assert.equal(view.state, 'hidden');
  reg.installing = null;
  reg.waiting = next;
  next.become('installed');
  assert.equal(view.state, 'ready');
});

test('업데이트: 첫 설치(claim 포함)에는 버튼도 새로고침도 없다', () => {
  const { updater, reg, view, track } = setup({ controlled: false });
  const first = new FakeWorker();
  reg.installing = first;
  track();
  reg.installing = null;
  reg.waiting = first;
  first.become('installed');
  reg.waiting = null;
  reg.active = first;
  first.become('activated');
  updater.controllerChanged();
  assert.equal(view.state, 'hidden');
  assert.equal(view.reloads, 0);
});

test('업데이트: 첫 워커가 등록 확인보다 먼저 활성화되고 claim이 늦게 와도 업데이트가 아니다', () => {
  const { updater, reg, view, track } = setup({ controlled: false });
  reg.active = new FakeWorker();
  track();
  updater.controllerChanged();
  assert.equal(view.state, 'hidden');
  assert.equal(view.reloads, 0);
  updater.controllerChanged(); // 그 뒤의 교체는 업데이트다
  assert.equal(view.state, 'ready');
});

test('업데이트: 컨트롤러 없이 열린 페이지에서 버튼을 누르면 적용 후 새로고침한다', () => {
  const { updater, reg, view, track } = setup({ controlled: false });
  reg.active = new FakeWorker();
  reg.waiting = new FakeWorker();
  track();
  assert.equal(view.state, 'ready');
  updater.apply();
  updater.controllerChanged();
  assert.equal(view.reloads, 1);
});

test('업데이트: 다른 탭이 적용하면 새로고침하지 않고 버튼만 띄운다', () => {
  const { updater, view, track } = setup();
  track();
  view.menu = false; // 플레이 중
  updater.controllerChanged();
  assert.equal(view.reloads, 0);
  assert.equal(view.state, 'ready');
  view.menu = true;
  updater.apply();
  assert.equal(view.reloads, 1);
});

test('업데이트: 누른 직후 판을 시작했으면 새로고침을 미룬다', () => {
  const { updater, view, track } = setup({ waiting: true });
  track();
  updater.apply();
  view.menu = false;
  updater.controllerChanged();
  assert.equal(view.reloads, 0);
  assert.equal(view.state, 'ready');
  updater.apply(); // 메뉴 밖에서는 무시
  assert.equal(view.reloads, 0);
  view.menu = true;
  updater.apply();
  assert.equal(view.reloads, 1);
});

test('업데이트: 적용하려던 버전이 밀려나면 버튼을 다시 누를 수 있다', () => {
  const { updater, reg, view, track } = setup({ waiting: true });
  track();
  const old = reg.waiting!;
  updater.apply();
  reg.waiting = new FakeWorker();
  old.become('redundant');
  assert.equal(view.state, 'ready');
});

// ── 서비스 워커 ──

const SCOPE = 'https://example.test/last-ember/';

class FakeCache {
  entries = new Map<string, string>();
  async match(req: { url: string } | string): Promise<string | undefined> {
    return this.entries.get(typeof req === 'string' ? req : req.url);
  }
  async put(url: string, response: string): Promise<void> {
    this.entries.set(url, response);
  }
}

function loadWorker(version: string, windows: string[], install?: { precache: string[]; response: Response }) {
  const store = new Map<string, FakeCache>(); // Map은 CacheStorage.keys()처럼 만든 순서를 유지한다
  const handlers: Record<string, (event: unknown) => void> = {};
  const calls = { skipWaiting: 0, claim: 0, network: [] as string[] };
  const caches = {
    open: async (name: string) => store.get(name) ?? store.set(name, new FakeCache()).get(name)!,
    keys: async () => [...store.keys()],
    delete: async (name: string) => store.delete(name),
    match: async (req: { url: string }) => {
      for (const cache of store.values()) {
        const hit = await cache.match(req);
        if (hit) return hit;
      }
      return undefined;
    },
  };
  const self = {
    registration: { scope: SCOPE },
    clients: { claim: async () => void calls.claim++, matchAll: async () => windows.map((url) => ({ url })) },
    skipWaiting: () => void calls.skipWaiting++,
    addEventListener: (type: string, handler: (event: unknown) => void) => {
      handlers[type] = handler;
    },
  };
  const source = readFileSync(new URL('../../scripts/pwa-sw.js', import.meta.url), 'utf8')
    .replace('__VERSION__', version)
    .replace('__PRECACHE__', JSON.stringify(install?.precache ?? []));
  const fetch = async (req: { url: string }) => {
    if (install) return install.response;
    calls.network.push(req.url);
    return 'network';
  };
  runInContext(source, createContext({ self, caches, fetch, URL, Response, location: new URL(SCOPE) }));

  const dispatch = async (type: string, init: object = {}) => {
    let done: Promise<unknown> | undefined;
    handlers[type]({ ...init, waitUntil: (p: Promise<unknown>) => (done = p), respondWith: (p: Promise<unknown>) => (done = p) });
    return done;
  };
  const get = (path: string) => dispatch('fetch', { request: { method: 'GET', mode: 'cors', url: SCOPE + path } });
  return { store, calls, caches, dispatch, get };
}

test('서비스 워커: SKIP_WAITING 메시지를 받아야 대기를 건너뛰고, 활성화하면 열린 탭을 맡되 캐시는 지우지 않는다', async () => {
  const sw = loadWorker('v2', [SCOPE]);
  await sw.caches.open('last-ember-v1');
  await sw.caches.open('last-ember-v2');
  assert.equal(sw.calls.skipWaiting, 0);
  await sw.dispatch('message', { data: { type: 'SKIP_WAITING' } });
  assert.equal(sw.calls.skipWaiting, 1);
  await sw.dispatch('activate');
  assert.equal(sw.calls.claim, 1);
  assert.deepEqual([...sw.store.keys()], ['last-ember-v1', 'last-ember-v2']);
});

test('서비스 워커: 이전 방식의 캐시만 있으면 한 번은 대기 없이 적용하고 그 캐시는 남긴다', async () => {
  const sw = loadWorker('v2', [SCOPE], { precache: [], response: new Response() });
  (await sw.caches.open('last-ember-v1')).entries.set(SCOPE + 'assets/index-v1.js', 'old');
  await sw.dispatch('install');
  assert.equal(sw.calls.skipWaiting, 1);
  await sw.dispatch('activate');
  assert.deepEqual([...sw.store.keys()], ['last-ember-v1', 'last-ember-v2']);
  assert.equal(await sw.get('assets/index-v1.js'), 'old'); // 판을 진행 중인 이전 탭
});

test('서비스 워커: 첫 설치와 새 방식끼리의 업데이트는 대기한다', async () => {
  const first = loadWorker('v1', [], { precache: [], response: new Response() });
  await first.dispatch('install');
  assert.equal(first.calls.skipWaiting, 0);

  const next = loadWorker('v2', [], { precache: [], response: new Response() });
  await next.caches.open('last-ember-v0'); // 아직 지우지 않은 이전 방식의 캐시
  (await next.caches.open('last-ember-v1')).entries.set(SCOPE + '__activated__', 'marker');
  await next.dispatch('install');
  assert.equal(next.calls.skipWaiting, 0);
});

test('서비스 워커: 활성화에 이르지 못한 새 캐시가 남아 있어도 이전 방식 전환으로 본다', async () => {
  const sw = loadWorker('v3', [], { precache: [], response: new Response() });
  await sw.caches.open('last-ember-v1');
  await sw.caches.open('last-ember-v2'); // 설치 도중 브라우저가 꺼진 경우
  await sw.dispatch('install');
  assert.equal(sw.calls.skipWaiting, 1);
});

test('서비스 워커: 설치에 실패하면 이전 SW를 밀어내지 않는다', async () => {
  const sw = loadWorker('v2', [], { precache: ['index.html'], response: new Response('', { status: 500 }) });
  await sw.caches.open('last-ember-v1');
  await assert.rejects(sw.dispatch('install'));
  assert.equal(sw.calls.skipWaiting, 0);
  assert.deepEqual([...sw.store.keys()], ['last-ember-v1']);
});

test('서비스 워커: 창이 하나면 이전 캐시만 지우고, 설치 중인 새 버전과 남의 캐시는 남긴다', async () => {
  // 같은 출처의 스코프 밖 창은 세지 않는다.
  const sw = loadWorker('v2', [SCOPE, 'https://example.test/other/']);
  for (const name of ['last-ember-v0', 'other-app', 'last-ember-v1', 'last-ember-v2', 'last-ember-v3']) await sw.caches.open(name);
  await sw.dispatch('message', { data: { type: 'CLEANUP' } });
  assert.deepEqual([...sw.store.keys()], ['other-app', 'last-ember-v2', 'last-ember-v3']);
});

test('서비스 워커: 창이 둘 이상이면 이전 캐시를 남겨 이전 탭의 해시 파일을 계속 준다', async () => {
  const sw = loadWorker('v2', [SCOPE, SCOPE + '?second']);
  (await sw.caches.open('last-ember-v1')).entries.set(SCOPE + 'assets/boss-v1.wav', 'old');
  await sw.caches.open('last-ember-v2');
  await sw.dispatch('message', { data: { type: 'CLEANUP' } });
  assert.equal(sw.store.size, 2);
  assert.equal(await sw.get('assets/boss-v1.wav'), 'old');
  assert.deepEqual(sw.calls.network, []);
});

test('서비스 워커: 해시 없는 파일은 이전 캐시에서 가져오지 않는다', async () => {
  const sw = loadWorker('v2', []);
  (await sw.caches.open('last-ember-v1')).entries.set(SCOPE + 'favicon.ico', 'old');
  assert.equal(await sw.get('favicon.ico'), 'network');
});

test('서비스 워커: 리다이렉트를 거친 응답은 페이지 이동에 쓸 수 있는 응답으로 바꿔 담는다', async () => {
  const redirected = Object.defineProperty(new Response('<html>', { headers: { 'content-type': 'text/html' } }), 'redirected', { value: true });
  const sw = loadWorker('v1', [], { precache: ['index.html'], response: redirected });
  await sw.dispatch('install');
  const stored = sw.store.get('last-ember-v1')!.entries.get(SCOPE + 'index.html') as unknown as Response;
  assert.equal(stored.redirected, false);
  assert.equal(stored.headers.get('content-type'), 'text/html');
  assert.equal(await stored.text(), '<html>');
});

// ── precache 목록 ──

test('precache: 설정 파일과 설치용 아이콘은 빼고 게임 파일(음원 포함)은 담는다', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ember-pwa-'));
  try {
    const kept = ['assets/index-x.js', 'assets/loop-x.mp3', 'assets/hit-x.wav', 'favicon.ico', 'index.html', 'manifest.webmanifest'];
    const dropped = [
      '_headers',
      'robots.txt',
      'last-ember-cover.png',
      'icons/apple-touch-icon.png',
      'icons/icon-192.png',
      'icons/icon-512.png',
      'icons/icon-maskable-512.png',
    ];
    for (const file of [...kept, ...dropped]) {
      mkdirSync(dirname(join(dir, file)), { recursive: true });
      writeFileSync(join(dir, file), file);
    }
    const plugin = pwa() as unknown as { configResolved(c: object): void; closeBundle(): void };
    plugin.configResolved({ root: dir, build: { outDir: '.' } });
    plugin.closeBundle();
    const sw = readFileSync(join(dir, 'sw.js'), 'utf8');
    const list = JSON.parse(/const PRECACHE = (\[[\s\S]*?\]);/.exec(sw)![1]) as string[];
    assert.deepEqual(list.sort(), ['./', ...kept].sort());
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

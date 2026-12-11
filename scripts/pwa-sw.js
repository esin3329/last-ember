// LAST EMBER 서비스 워커 템플릿. 빌드 시 scripts/vite-pwa.ts가 버전과 precache 목록 자리표시자를 채워 dist/sw.js로 내보낸다.
// 전략: 실행에 필요한 빌드 산출물을 버전별 캐시에 미리 받아 두고(precache) 그 캐시에서 응답한다.
// - 새 버전은 자기 캐시를 따로 채우고 대기한다. 메뉴의 업데이트 버튼(client/src/pwa.ts)을 누르거나
//   열려 있는 탭이 모두 닫혀야 활성화된다.
// - 예외 한 번: 업데이트 버튼이 없던 이전 방식의 SW를 대신할 때는 기다리지 않는다. 그 페이지에는 적용을
//   요청할 방법이 없다. 열려 있는 화면은 새로고침하지 않고, 다음 페이지 이동부터 새 버전을 준다.
// - 활성화 뒤에도 이전 빌드로 열려 있는 탭이 있을 수 있으므로 이전 캐시는 바로 지우지 않는다.
//   창이 하나만 남았다고 확인되면 그때 지운다(CLEANUP).
// - /api/ 는 가로채지 않는다(랭킹은 항상 네트워크, 실패 시 앱의 기존 오프라인 처리).
const VERSION = '__VERSION__';
const PRECACHE = __PRECACHE__;

const CACHE_PREFIX = 'last-ember-';
const CACHE = CACHE_PREFIX + VERSION;
const SCOPE = self.registration.scope; // 항상 '/'로 끝난다. 루트든 /last-ember/든 동일하게 동작.
const API_PREFIX = new URL('api/', SCOPE).href;
const ASSET_PREFIX = new URL('assets/', SCOPE).href; // 파일 이름에 내용 해시가 붙는 빌드 산출물
const ENTRY = new URL('index.html', SCOPE).href;
const ROOT = new URL('./', SCOPE).href;
const VERSION_TIMEOUT_MS = 3000;

// 이전 방식에서 처음 넘어오는지: 지금 활성인 SW가 버전 질문에 답하지 않는다(이전 방식에는 message 처리가 없다).
// 캐시는 비워지거나 일부만 남을 수 있어 판단 근거로 쓰지 않는다. 활성 SW가 없으면 첫 설치라 기다릴 일이 없다.
// 새 방식의 SW가 제때 답하지 못해 잘못 판단해도 새로고침은 일어나지 않고, 열린 화면에는 버튼이 뜬다.
function replacesLegacy() {
  const active = self.registration.active;
  if (!active) return false;
  return new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel();
    const done = (legacy) => {
      clearTimeout(timer);
      port1.close();
      resolve(legacy);
    };
    const timer = setTimeout(() => done(true), VERSION_TIMEOUT_MS);
    port1.onmessage = () => done(false);
    active.postMessage({ type: 'GET_VERSION' }, [port2]);
  });
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      try {
        await Promise.all(
          PRECACHE.map(async (path) => {
            const url = new URL(path, SCOPE).href;
            // HTTP 캐시를 우회해 배포된 최신 파일을 받는다. 하나라도 실패하면 설치 전체가 실패하고 이전 버전이 유지된다.
            const res = await fetch(url, { cache: 'reload' });
            if (!res.ok) throw new Error(`precache ${res.status}: ${url}`);
            // Cloudflare Pages는 /index.html을 /로 리다이렉트한다. 리다이렉트를 거친 응답은 페이지 이동에
            // 돌려줄 수 없어(오류 화면) 본문과 헤더만 옮겨 담는다.
            await cache.put(url, res.redirected ? new Response(res.body, { status: res.status, headers: res.headers }) : res);
          }),
        );
      } catch (err) {
        await caches.delete(CACHE);
        throw err;
      }
      if (await replacesLegacy()) await self.skipWaiting();
    })(),
  );
});

// 이전 캐시는 여기서 지우지 않는다. 이전 빌드로 판을 진행 중인 탭이 아직 쓴다(cleanup 참고).
self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('message', (event) => {
  const type = event.data?.type;
  if (type === 'GET_VERSION') event.ports[0]?.postMessage(VERSION);
  else if (type === 'SKIP_WAITING') self.skipWaiting();
  else if (type === 'CLEANUP') event.waitUntil(cleanup());
});

// 이 버전보다 먼저 만들어진 캐시를 지운다. 페이지가 새로 열릴 때마다 요청한다.
async function cleanup() {
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  // 다른 창이 있으면 이전 빌드를 쓰고 있을 수 있다. includeUncontrolled는 같은 출처 전체를 주므로 스코프로 거른다.
  if (windows.filter((c) => c.url.startsWith(SCOPE)).length > 1) return;
  // keys()는 만든 순서다. 뒤에 있는 캐시는 설치 중이거나 대기 중인 새 버전의 것이므로 남긴다.
  const keys = (await caches.keys()).filter((k) => k.startsWith(CACHE_PREFIX));
  await Promise.all(keys.slice(0, Math.max(keys.indexOf(CACHE), 0)).map((k) => caches.delete(k)));
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin || !url.href.startsWith(SCOPE) || url.href.startsWith(API_PREFIX)) return;
  const isEntry = url.href.split(/[?#]/)[0] === ROOT || url.href.split(/[?#]/)[0] === ENTRY;
  if (req.mode === 'navigate' && !isEntry) return;
  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      // 캐시에는 정적 빌드 파일만 있다. precache와 모듈 요청의 Origin 헤더가
      // 달라도 Vary: Origin을 붙이는 호스트에서 같은 파일을 오프라인으로 제공한다.
      const options = { ignoreSearch: true, ignoreVary: true };
      const hit = await cache.match(req.mode === 'navigate' ? ENTRY : req, options);
      if (hit) return hit;
      // 이전 빌드로 열려 있는 탭은 음원·아이콘을 뒤늦게 이전 해시 이름으로 요청한다. 남겨 둔 캐시에서 준다.
      if (url.href.startsWith(ASSET_PREFIX)) {
        const old = await caches.match(req, options);
        if (old) return old;
      }
      return fetch(req);
    })(),
  );
});

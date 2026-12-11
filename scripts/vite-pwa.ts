// 빌드 산출물(dist) 전체를 훑어 서비스 워커 precache 목록과 버전 해시를 만들어 dist/sw.js로 쓴다.
// 파일 이름·내용이 하나라도 바뀌면 VERSION이 바뀌므로 브라우저가 새 서비스 워커로 인식한다.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';

// 게임 실행에 필요 없는 파일: 서비스 워커 자신, 링크 미리보기용 대표 이미지, 크롤러용 robots.txt,
// 홈 화면 설치 때만 OS가 받아 가는 아이콘. _headers는 Cloudflare Pages가 설정으로 읽고 제공하지 않아(404)
// precache에 들어가면 서비스 워커 설치 전체가 실패한다.
const EXCLUDE = new Set([
  'sw.js',
  '_headers',
  'robots.txt',
  'last-ember-cover.png',
  'icons/apple-touch-icon.png',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-512.png',
]);

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
}

export function pwa(): Plugin {
  let outDir = '';
  return {
    name: 'last-ember-pwa',
    apply: 'build',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      const template = readFileSync(fileURLToPath(new URL('./pwa-sw.js', import.meta.url)), 'utf8');
      const files = walk(outDir)
        .map((f) => relative(outDir, f).split(sep).join('/'))
        .filter((f) => !EXCLUDE.has(f))
        .sort();
      const hash = createHash('sha256').update(template);
      for (const f of files) hash.update(f).update('\0').update(readFileSync(join(outDir, f)));
      const version = hash.digest('hex').slice(0, 12);
      // 페이지가 자기 빌드를 알 수 있게 같은 버전을 index.html에 적는다(client/src/pwa.ts가 서비스 워커의 답과 비교한다).
      // 번들에 넣으면 해시가 자기 자신에 의존하므로 해시를 계산한 뒤에 넣는다.
      const index = join(outDir, 'index.html');
      const html = readFileSync(index, 'utf8');
      if (!html.includes('</head>')) throw new Error('index.html에 </head>가 없어 빌드 id를 넣지 못했습니다');
      writeFileSync(index, html.replace('</head>', () => `  <meta name="ember-build" content="${version}" />\n</head>`));
      // './'는 스코프 루트(디렉터리 URL), 나머지는 스코프 기준 상대 경로.
      const precache = ['./', ...files];
      writeFileSync(join(outDir, 'sw.js'), template.replace('__VERSION__', () => version).replace('__PRECACHE__', () => JSON.stringify(precache, null, 2)));
    },
  };
}

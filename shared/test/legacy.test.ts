// 폐기한 v2~v5 판의 재생. fixtures/legacy-replays.json은 옛 코드가 남긴 결과다(복사본이 아니라 원본으로 녹화):
//   v3~v5: 60e044c의 서버에 실제 프로토콜로 제출해 DB에 저장된 행
//   v2:    60e044c에서는 발급할 수 없으므로 v2를 만들던 18f9b5c의 엔진으로 기록
// 새 엔진으로는 모두 다른 결과가 나오는 판만 골랐다. 결과가 달라지면 fixture가 아니라 코드를 고친다.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { RETIRED_SIM_VERSIONS, rulesFor } from '../defs.ts';
import { decodeFrame, expandRuns } from '../input.ts';
import * as legacyDefs from '../legacy/defs.ts';
import { simulate as legacySimulate } from '../legacy/replay.ts';
import { replayEngineFor } from '../replayEngine.ts';
import { simulate } from '../replay.ts';
import { type RunResult, resultOf } from '../sim.ts';

interface Recorded {
  version: number;
  seed: number;
  segmentFrames: number;
  segmentSeeds: number[];
  inputs: number[];
  result: RunResult;
}

const { runs } = JSON.parse(readFileSync(new URL('./fixtures/legacy-replays.json', import.meta.url), 'utf8')) as { runs: Recorded[] };

/** 웹 리플레이 뷰어(client/src/main.ts)와 같은 순서로 재생한다. */
function playBack(r: Recorded): RunResult {
  const engine = replayEngineFor(r.version);
  assert.ok(engine, `v${r.version}`);
  const s = engine.createSim(r.seed);
  const frame = { mx: 0, my: 0, dash: false, choice: -1 };
  let next = 0;
  for (const code of expandRuns(r.inputs)) {
    if (s.phase === 'dead' || s.phase === 'won') break;
    if (engine.segmentDue(s)) {
      assert.ok(next < r.segmentSeeds.length, '구간 시드가 모자라면 안 된다');
      engine.beginSegment(s, r.segmentSeeds[next++]);
    }
    engine.step(s, decodeFrame(code, frame));
  }
  return resultOf(s);
}

test('fixture는 v2~v5 각각의 승리와 사망을 담는다', () => {
  for (const version of RETIRED_SIM_VERSIONS) {
    const mine = runs.filter((r) => r.version === version);
    assert.ok(mine.some((r) => r.result.won), `v${version} 승리`);
    assert.ok(mine.some((r) => !r.result.won), `v${version} 사망`);
    for (const r of mine) assert.equal(r.segmentFrames, legacyDefs.rulesFor(version)!.segmentFrames);
  }
});

test('옛 엔진으로 녹화한 판은 저장된 점수·시간·결과·체크섬 그대로 재생된다', () => {
  for (const r of runs) {
    assert.deepEqual(legacySimulate(r.seed, r.inputs, r), r.result, `v${r.version} seed ${r.seed}`);
    assert.deepEqual(playBack(r), r.result, `뷰어 경로 v${r.version} seed ${r.seed}`);
  }
});

test('같은 입력을 지금 엔진에 넣으면 다른 판이 되고, 지금 엔진은 폐기한 버전의 규칙을 갖지 않는다', () => {
  for (const r of runs) {
    assert.equal(rulesFor(r.version), null);
    assert.notEqual(simulate(r.seed, r.inputs, r).checksum, r.result.checksum, `v${r.version} seed ${r.seed}`);
  }
});

test('엔진이 없는 버전은 재생하지 않는다', () => {
  for (const version of [0, 1, 8]) assert.equal(replayEngineFor(version), null, `v${version}`);
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { evolutionRecipes } from '../src/evolutionGuide.ts';
import { EVOLUTIONS, UPGRADE_COUNT, UPGRADE_META } from '../../shared/defs.ts';
import { canEvolve } from '../../shared/sim.ts';

test('도감은 defs의 모든 진화를 빠짐없이 같은 순서로 보여 준다', () => {
  const evolved = evolutionRecipes().map((r) => r.evolved);
  assert.deepEqual(evolved, EVOLUTIONS.map((e) => UPGRADE_META[e.evo].name));
  // 진화 표시가 붙은 강화가 조합표에서 누락되면 도감에도 빠진다
  assert.deepEqual([...evolved].sort(), UPGRADE_META.filter((m) => m.evo).map((m) => m.name).sort());
});

test('도감의 요구 레벨은 실제 진화 판정의 최솟값과 같다', () => {
  evolutionRecipes().forEach((r, i) => {
    const { evo, weapon, passive } = EVOLUTIONS[i];
    assert.equal(r.weapon, UPGRADE_META[weapon].name);
    assert.equal(r.passive, UPGRADE_META[passive].name);
    const levels = new Array<number>(UPGRADE_COUNT).fill(0);
    levels[weapon] = r.weaponLevel;
    levels[passive] = r.passiveLevel;
    assert.equal(canEvolve(levels, evo), true);
    levels[weapon]--;
    assert.equal(canEvolve(levels, evo), false);
    levels[weapon]++;
    levels[passive]--;
    assert.equal(canEvolve(levels, evo), false);
  });
});

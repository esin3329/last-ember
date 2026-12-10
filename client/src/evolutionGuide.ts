// 메인 메뉴의 무기 진화 도감 데이터. shared/defs.ts만 원본으로 삼는다(이름·조건을 따로 적지 않는다).
// DOM에 의존하지 않아 Node에서 시험할 수 있다. 화면 구성은 ui.ts가 한다.

import { EVOLUTIONS, EVO_PASSIVE_LV, UPGRADE_META, maxLevel } from '../../shared/defs.ts';

export interface EvolutionRecipe {
  weapon: string;
  weaponLevel: number;
  passive: string;
  passiveLevel: number;
  evolved: string;
  color: string;
  desc: string;
}

export function evolutionRecipes(): EvolutionRecipe[] {
  return EVOLUTIONS.map(({ evo, weapon, passive }) => ({
    weapon: UPGRADE_META[weapon].name,
    weaponLevel: maxLevel(weapon),
    passive: UPGRADE_META[passive].name,
    passiveLevel: EVO_PASSIVE_LV,
    evolved: UPGRADE_META[evo].name,
    color: UPGRADE_META[evo].color,
    desc: UPGRADE_META[evo].desc(1),
  }));
}

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GamepadInput, type PadLike } from '../src/gamepad.ts';
import { CONFIRM_DELAY_MS, MenuCursor, navigable } from '../src/menuNav.ts';

const A = 0, X = 2, RB = 5, START = 9, UP = 12, DOWN = 13, LEFT = 14, RIGHT = 15;

function pad(down: number[] = [], axes: number[] = [0, 0]): PadLike {
  return {
    connected: true,
    mapping: 'standard',
    id: 'test-pad',
    axes,
    buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: down.includes(i), value: down.includes(i) ? 1 : 0 })),
  };
}

function setup(initial: string | null) {
  const log: string[] = [];
  const state = { surface: initial };
  const gp = new GamepadInput({
    dash: () => log.push('dash'),
    choice: (i) => log.push(`choice${i}`),
    pause: () => log.push('pause'),
    disconnect: () => log.push('disconnect'),
    surface: () => state.surface,
    navigate: (d) => log.push(`nav${d}`),
    confirm: () => log.push('confirm'),
  });
  const poll = (down: number[] = [], axes?: number[]) => gp.poll([pad(down, axes)]);
  poll(); // 기준선
  return { gp, log, state, poll };
}

test('메뉴: D-pad와 스틱은 누른 순간 한 칸만 이동하고 이동 축은 내지 않는다', () => {
  const { gp, log, poll } = setup('menu');
  for (const [btn, delta] of [[DOWN, 1], [UP, -1], [RIGHT, 1], [LEFT, -1]]) {
    for (let i = 0; i < 10; i++) poll([btn]);
    assert.deepEqual([gp.mx, gp.my], [0, 0]);
    poll();
    assert.equal(log.at(-1), `nav${delta}`);
  }
  assert.equal(log.length, 4);
  poll([], [0, 1]);
  poll([], [0.7, 0.7]); // 같은 방향(아래)으로 스틱이 흔들려도 다시 이동하지 않는다
  poll([], [0, -1]);
  assert.deepEqual(log.slice(4), ['nav1', 'nav-1']);
});

test('메뉴: A만 확인이고 한 번 누르면 한 번, 대시·선택은 새지 않으며 Start는 유지된다', () => {
  const { log, poll } = setup('pause');
  for (let i = 0; i < 30; i++) poll([A]);
  poll();
  poll([RB]);
  poll([X]);
  poll();
  poll([START]);
  assert.deepEqual(log, ['confirm', 'pause']);
});

test('화면이 바뀌면 누르고 있던 방향은 놓기 전까지 다음 화면과 플레이에 전달되지 않는다', () => {
  const { gp, log, state, poll } = setup(null);
  poll([], [1, 0]);
  assert.equal(gp.mx, 1);
  state.surface = 'result'; // 플레이 → 결과
  for (let i = 0; i < 5; i++) poll([], [1, 0]);
  assert.deepEqual(log, []);
  poll();
  poll([], [1, 0]);
  assert.deepEqual(log, ['nav1']);
  state.surface = null; // 결과 → 플레이
  poll([], [1, 0]);
  poll([], [1, 0]);
  assert.deepEqual([gp.mx, gp.my], [0, 0]);
  poll();
  poll([], [1, 0]);
  assert.equal(gp.mx, 1);
});

test('A를 누른 채 화면이 바뀌어도 새 확인이나 대시가 생기지 않는다', () => {
  const { log, state, poll } = setup('menu');
  poll([A]);
  state.surface = null; // 확인 → 게임 시작
  for (let i = 0; i < 5; i++) poll([A]);
  assert.deepEqual(log, ['confirm']);
  state.surface = 'pause';
  poll([A]);
  assert.deepEqual(log, ['confirm']);
  poll();
  poll([A]);
  assert.deepEqual(log, ['confirm', 'confirm']);
});

test('메뉴에서 처음 잡거나 resync한 패드의 눌린 입력은 무시한다', () => {
  const log: string[] = [];
  const gp = new GamepadInput({
    dash: () => log.push('dash'), choice: () => {}, pause: () => {}, disconnect: () => {},
    surface: () => 'menu', navigate: () => log.push('nav'), confirm: () => log.push('confirm'),
  });
  gp.poll([pad([A, DOWN])]);
  gp.poll([pad([A, DOWN])]);
  gp.poll([pad()]);
  gp.resync();
  gp.poll([pad([DOWN])]);
  gp.poll([pad([DOWN])]);
  assert.deepEqual(log, []);
});

// ── MenuCursor: 필요한 DOM 표면만 흉내 낸다 ──

interface Fake {
  tag: string;
  disabled?: boolean;
  hidden?: boolean;
  primary?: boolean;
}

function dom(specs: Fake[]) {
  let active: HTMLElement | null = null;
  const clicks: string[] = [];
  const nodes = specs.map((spec) => {
    const classes = new Set(spec.primary ? ['primary'] : []);
    const el = {
      spec,
      tagName: spec.tag.toUpperCase(),
      tabIndex: 0,
      parentElement: null,
      classList: { add: (c: string) => classes.add(c), remove: (c: string) => classes.delete(c), contains: (c: string) => classes.has(c) },
      matches: () => spec.disabled === true,
      closest: (q: string) => (spec.hidden && q.includes('.hidden') ? el : null),
      checkVisibility: () => true,
      focus: () => { active = el as unknown as HTMLElement; },
      blur: () => { active = null; },
      click: () => clicks.push(spec.tag),
    };
    return el as unknown as HTMLElement;
  });
  const surface = { querySelectorAll: () => nodes, matches: () => false } as unknown as HTMLElement;
  const cursor = new MenuCursor(() => active);
  const marked = () => nodes.findIndex((n) => n.classList.contains('pad-focus'));
  return { nodes, surface, cursor, clicks, marked, focused: () => nodes.indexOf(active as HTMLElement), blur: () => { active = null; } };
}

test('숨김·비활성 컨트롤은 건너뛰고 끝에서 순환한다', () => {
  const d = dom([{ tag: 'a' }, { tag: 'b', disabled: true }, { tag: 'c', hidden: true }, { tag: 'd', primary: true }]);
  assert.equal(navigable(d.nodes[1]), false);
  assert.equal(navigable(d.nodes[2]), false);
  d.cursor.sync(d.surface, 0);
  assert.equal(d.focused(), -1); // 패드를 쓰기 전에는 포커스를 건드리지 않는다
  d.cursor.move(1);
  assert.equal(d.focused(), 3); // 첫 입력은 기본 항목을 보여 주기만 한다
  d.cursor.move(1);
  assert.equal(d.focused(), 0);
  d.cursor.move(-1);
  assert.equal(d.focused(), 3);
});

test('확인은 표시된 항목만, 화면 전환 직후가 아닐 때 누른다', () => {
  const d = dom([{ tag: 'a' }, { tag: 'b', primary: true }]);
  d.cursor.padActive = true;
  d.cursor.sync(d.surface, 1000);
  assert.equal(d.marked(), 1);
  d.cursor.confirm(1000 + CONFIRM_DELAY_MS - 1);
  assert.deepEqual(d.clicks, []);
  d.cursor.confirm(1000 + CONFIRM_DELAY_MS);
  assert.deepEqual(d.clicks, ['b']);
  d.cursor.release(); // 마우스·키보드 사용
  d.cursor.confirm(5000);
  assert.deepEqual(d.clicks, ['b']); // 먼저 다시 표시한다
  d.cursor.confirm(5001);
  assert.deepEqual(d.clicks, ['b', 'b']);
  d.blur(); // 비활성화 등으로 포커스를 잃음
  d.cursor.confirm(6000);
  assert.deepEqual(d.clicks, ['b', 'b']);
});

test('화면을 벗어나면 패드 포커스를 풀고, 미리 고르지 않는 화면은 입력 전까지 표시하지 않는다', () => {
  const d = dom([{ tag: 'a', primary: true }]);
  d.cursor.padActive = true;
  d.cursor.sync(d.surface, 0);
  d.cursor.sync(null, 10);
  assert.deepEqual([d.focused(), d.marked()], [-1, -1]);
  d.cursor.confirm(1000);
  assert.deepEqual(d.clicks, []);
  d.cursor.sync(d.surface, 2000, false);
  assert.equal(d.focused(), -1);
  d.cursor.move(1);
  assert.equal(d.focused(), 0);
});

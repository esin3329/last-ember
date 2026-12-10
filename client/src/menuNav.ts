// 게임패드 메뉴 조작: 열려 있는 화면 안의 컨트롤 사이로 포커스를 옮기고 A로 누른다.
// 키보드·마우스의 기본 동작은 건드리지 않는다. 패드를 쓸 때만 포커스를 직접 옮기고 표시한다.

const SELECTOR = 'button, input, select, textarea, summary, a[href], [tabindex]';
const FOCUS_CLASS = 'pad-focus';
/** 화면이 뜨자마자 누른 A는 무시한다. 대시를 연타하다 결과 화면을 넘겨 버리는 것을 막는다. */
export const CONFIRM_DELAY_MS = 300;

/** 지금 화면에 보이고 누를 수 있는 컨트롤인지. */
export function navigable(el: HTMLElement): boolean {
  if (el.matches(':disabled') || el.tabIndex < 0) return false;
  if (el.closest('.hidden, [hidden], [inert]')) return false;
  // 접힌 <details> 안에서는 그 summary만 누를 수 있다.
  const closed = el.closest('details:not([open])');
  if (closed && !(el.tagName === 'SUMMARY' && el.parentElement === closed)) return false;
  // 이전 Safari에서도 패드 메뉴를 쓸 수 있게 한다.
  return typeof el.checkVisibility === 'function'
    ? el.checkVisibility({ visibilityProperty: true })
    : el.getClientRects().length > 0 && getComputedStyle(el).visibility === 'visible';
}

export class MenuCursor {
  /** 마지막으로 쓴 입력 장치가 패드인지. 참일 때만 새 화면에 포커스를 미리 둔다. */
  padActive = false;

  private surface: HTMLElement | null = null;
  private cursor: HTMLElement | null = null;
  private shownAt = 0;
  private readonly focused: () => Element | null;

  constructor(focused: () => Element | null) {
    this.focused = focused;
  }

  /** 열려 있는 화면을 알려 준다(플레이 중이면 null). 매 프레임 불러도 된다. */
  sync(surface: HTMLElement | null, now: number, preselect = true): void {
    if (surface === this.surface) return;
    // 이전 화면에 남은 포커스가 플레이 키 입력이나 다음 화면으로 새지 않게 푼다.
    if (this.cursor) {
      this.cursor.classList.remove(FOCUS_CLASS);
      if (this.focused() === this.cursor) this.cursor.blur();
      this.cursor = null;
    }
    this.surface = surface;
    this.shownAt = now;
    if (preselect && this.padActive) this.show(this.fallback(this.items()));
  }

  /** 문서 순서로 한 칸 이동한다(끝에서는 반대편으로). 표시된 포커스가 없으면 먼저 보여 주기만 한다. */
  move(delta: 1 | -1): void {
    const items = this.items();
    const at = this.indexOfFocus(items);
    if (at < 0) this.show(this.fallback(items));
    else this.show(items[(at + delta + items.length) % items.length]);
  }

  confirm(now: number): void {
    const items = this.items();
    const at = this.indexOfFocus(items);
    const target = at < 0 ? this.fallback(items) : items[at];
    // 어디를 누르게 되는지 보이지 않는 상태에서는 실행하지 않는다.
    if (!target || at < 0 || target !== this.cursor || !target.classList.contains(FOCUS_CLASS)) {
      this.show(target);
      return;
    }
    if (now - this.shownAt >= CONFIRM_DELAY_MS) target.click();
  }

  /** 키보드·마우스·터치로 넘어갔다: 패드용 표시를 지운다. 포커스 자체는 그대로 둔다. */
  release(): void {
    this.padActive = false;
    this.cursor?.classList.remove(FOCUS_CLASS);
  }

  private items(): HTMLElement[] {
    const root = this.surface;
    if (!root) return [];
    // 화면 자체가 버튼인 경우(리플레이의 '메뉴로')도 포함한다.
    const all = Array.from(root.querySelectorAll<HTMLElement>(SELECTOR));
    if (root.matches(SELECTOR)) all.unshift(root);
    return all.filter(navigable);
  }

  private indexOfFocus(items: HTMLElement[]): number {
    return items.indexOf(this.focused() as HTMLElement);
  }

  private fallback(items: HTMLElement[]): HTMLElement | undefined {
    return items.find((el) => el.classList.contains('primary')) ?? items[0];
  }

  private show(el: HTMLElement | undefined): void {
    if (!el) return;
    this.cursor?.classList.remove(FOCUS_CLASS);
    this.cursor = el;
    el.classList.add(FOCUS_CLASS);
    el.focus();
  }
}

// 서비스 워커 등록(프로덕션 빌드 전용)과 업데이트 버튼. 상대 경로라 루트와 /last-ember/ 하위 경로 모두에서 같은 방식으로 동작한다.
// 등록 실패는 게임 실행에 영향이 없다: 오프라인 캐시만 없는 일반 웹페이지로 계속 동작한다.
//
// 새 버전은 대기 상태로 두고 메뉴에만 버튼을 띄운다. 이 탭에서 버튼을 눌렀을 때만 새로고침하므로
// 진행 중인 판은 끊기지 않는다. 다른 탭이 먼저 적용한 경우에도 이 탭은 버튼만 띄운다.

export type UpdateState = 'hidden' | 'ready' | 'applying';

export interface UpdateView {
  /** 지금 새로고침해도 잃는 것이 없는지(메뉴가 열려 있고 판을 시작하는 중이 아님) */
  canReload(): boolean;
  reload(): void;
  render(state: UpdateState): void;
}

export class Updater {
  private registration: ServiceWorkerRegistration | null = null;
  /**
   * 페이지를 열 때 컨트롤러가 있었는지. 없었다면 첫 controllerchange는 claim일 뿐 업데이트가 아니다.
   * 등록 시점의 registration.active로는 알 수 없다: 첫 설치의 워커가 claim보다 먼저 active가 될 수 있다.
   */
  private hadController: boolean;
  /** 다른 서비스 워커로 넘어갔는데 이 화면은 아직 이전 빌드 */
  private stale = false;
  private requested: ServiceWorker | null = null;
  private readonly view: UpdateView;

  constructor(view: UpdateView, controlled: boolean) {
    this.view = view;
    this.hadController = controlled;
  }

  track(registration: ServiceWorkerRegistration): void {
    this.registration = registration;
    this.watch(registration.installing);
    this.watch(registration.waiting);
    registration.addEventListener('updatefound', () => this.watch(registration.installing));
    this.refresh();
  }

  controllerChanged(): void {
    // 컨트롤러 없이 열린 페이지(강력 새로고침 등)라도 버튼을 눌렀다면 그 결과이므로 새로고침한다.
    if (!this.hadController && !this.requested) {
      this.hadController = true;
      return;
    }
    this.stale = true;
    // 버튼을 누른 뒤 판을 시작했다면 새로고침하지 않고 다음 메뉴에서 다시 누르게 한다.
    if (this.requested && this.view.canReload()) {
      this.view.reload();
      return;
    }
    this.requested = null;
    this.refresh();
  }

  apply(): void {
    if (!this.view.canReload()) return;
    const waiting = this.registration?.waiting;
    if (this.stale || !waiting) {
      this.view.reload();
      return;
    }
    this.requested = waiting;
    waiting.postMessage({ type: 'SKIP_WAITING' });
    this.refresh();
  }

  private watch(worker: ServiceWorker | null): void {
    worker?.addEventListener('statechange', () => {
      // 적용을 기다리던 버전이 더 새 버전에 밀려났다: 다시 누를 수 있게 한다.
      if (worker.state === 'redundant' && worker === this.requested) this.requested = null;
      this.refresh();
    });
  }

  private refresh(): void {
    // active가 없는 waiting은 첫 설치 과정이므로 업데이트가 아니다.
    const waiting = this.registration?.waiting != null && this.registration.active != null;
    this.view.render(!this.stale && !waiting ? 'hidden' : this.requested ? 'applying' : 'ready');
  }
}

/** 브라우저가 스스로 새 버전을 확인하는 것은 주로 페이지를 열 때라, 메뉴로 돌아올 때도 확인한다. */
const CHECK_INTERVAL_MS = 60_000;

export function registerServiceWorker(): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  const sw = navigator.serviceWorker;
  const menu = document.getElementById('menu')!;
  const ranked = document.getElementById('ranked-start') as HTMLButtonElement;
  const name = document.getElementById('name') as HTMLInputElement;
  const menuOpen = (): boolean => !menu.classList.contains('hidden');

  // 메뉴 안에 두므로 플레이·리플레이 중에는 보이지 않고, 게임패드 메뉴 조작에도 포함된다.
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'hidden';
  button.style.borderColor = 'var(--ember)';
  const tag = menu.querySelector('.tag');
  if (tag) tag.after(button);
  else menu.prepend(button);

  const updater = new Updater(
    {
      canReload: () => menuOpen() && !ranked.disabled,
      reload: () => {
        try {
          localStorage.setItem('ember.name', name.value); // 아직 게임을 시작하지 않고 적어 둔 이름
        } catch {
          /* 저장소를 사용할 수 없어도 새로고침한다 */
        }
        location.reload();
      },
      render: (state) => {
        button.classList.toggle('hidden', state === 'hidden');
        button.disabled = state === 'applying';
        button.textContent = state === 'applying' ? '업데이트 중…' : '새 버전이 있습니다 · 업데이트';
      },
    },
    sw.controller != null,
  );
  button.addEventListener('click', () => updater.apply());
  sw.addEventListener('controllerchange', () => updater.controllerChanged());

  window.addEventListener('load', () => {
    sw.register(new URL('sw.js', document.baseURI)).then(
      (registration) => {
        updater.track(registration);
        let checkedAt = 0;
        const check = (): void => {
          if (document.hidden || !menuOpen() || Date.now() - checkedAt < CHECK_INTERVAL_MS) return;
          checkedAt = Date.now();
          registration.update().catch(() => {}); // 오프라인이면 다음 기회에
        };
        // 페이지를 열 때의 자동 확인은 브라우저가 한참 미룰 수 있어 여기서 바로 확인한다. 첫 설치 때는 필요 없다.
        if (registration.active) check();
        document.addEventListener('visibilitychange', check);
        new MutationObserver(check).observe(menu, { attributeFilter: ['class'] });
      },
      (err) => console.warn('서비스 워커 등록 실패', err),
    );
    // 이 창이 유일하면 이전 버전의 캐시를 지워도 된다.
    void sw.ready.then((registration) => registration.active?.postMessage({ type: 'CLEANUP' }));
  });
}

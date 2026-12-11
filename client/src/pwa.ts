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
  /** 이 화면과 다른 빌드의 서비스 워커가 제어 중 */
  private stale = false;
  private requested: ServiceWorker | null = null;
  private readonly view: UpdateView;
  private readonly build: string | null;

  /** build는 이 화면의 빌드 id(index.html의 meta) */
  constructor(view: UpdateView, build: string | null) {
    this.view = view;
    this.build = build;
  }

  track(registration: ServiceWorkerRegistration): void {
    this.registration = registration;
    this.watch(registration.installing);
    this.watch(registration.waiting);
    registration.addEventListener('updatefound', () => this.watch(registration.installing));
    this.refresh();
  }

  controllerChanged(): void {
    // 버튼을 누른 뒤 판을 시작했다면 새로고침하지 않고 다음 메뉴에서 다시 누르게 한다.
    if (this.requested && this.view.canReload()) {
      this.view.reload();
      return;
    }
    this.requested = null;
    this.refresh();
  }

  /**
   * 제어 중인 서비스 워커가 답한 빌드 id. 컨트롤러 유무나 바뀐 순서로는 첫 설치의 claim과
   * 다른 탭이 적용한 업데이트를 구별할 수 없어 빌드를 직접 비교한다.
   */
  controllerBuild(id: string): void {
    this.stale = this.build != null && id !== this.build;
    this.refresh();
  }

  apply(): void {
    if (!this.view.canReload()) return;
    const waiting = this.registration?.waiting;
    if (!waiting) {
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
    document.querySelector<HTMLMetaElement>('meta[name="ember-build"]')?.content ?? null,
  );
  // 이전 방식의 SW는 답하지 않는다. 그때는 아무것도 바꾸지 않는다.
  const askBuild = (): void => {
    const worker = sw.controller;
    if (!worker) return;
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = (event) => {
      if (worker === sw.controller) updater.controllerBuild(event.data);
      port1.close();
    };
    worker.postMessage({ type: 'GET_VERSION' }, [port2]);
  };
  button.addEventListener('click', () => updater.apply());
  sw.addEventListener('controllerchange', () => {
    updater.controllerChanged();
    askBuild();
  });
  askBuild();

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

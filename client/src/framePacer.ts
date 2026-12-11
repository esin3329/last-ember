// 메인 루프의 프레임 간격 조절. 판이 멈춰 있는 화면(메뉴·일시정지·결과)의 배경은 30fps로만 그린다.
// DOM 의존 없음: requestAnimationFrame의 시각을 받아 이번 프레임에 처리할 시간만 돌려준다.

export const IDLE_FRAME_MS = 1000 / 30;
// 화면 갱신 시각의 흔들림 때문에 마감 직전에 온 프레임을 한 번 더 미루지 않게 한다.
const SLACK_MS = 4;

export class FramePacer {
  private lastFrame: number | null = null; // 직전 rAF 콜백
  private lastDrawn: number | null = null; // 직전에 처리한 프레임
  private deadline: number | null = null; // idle일 때 다음에 그릴 시각
  private forced = false;

  /**
   * 이번 프레임에서 진행할 시간(ms)을 돌려준다. 건너뛰어야 하면 null.
   * 전속(idle=false)에서는 직전 콜백과의 간격만 돌려주므로, 건너뛴 시간이 판으로 몰려들지 않는다.
   */
  next(now: number, idle: boolean): number | null {
    const sinceFrame = this.lastFrame === null ? 0 : Math.max(0, now - this.lastFrame);
    this.lastFrame = now;
    let elapsed = sinceFrame;
    if (!idle) {
      this.deadline = null;
    } else {
      const early = this.deadline !== null && now < this.deadline - SLACK_MS;
      if (early && !this.forced) return null;
      // 평소에는 마감을 간격만큼 밀어 평균 30fps를 지키고, 많이 밀렸으면 몰아 그리지 않고 새로 잡는다.
      this.deadline =
        this.deadline === null || early || now - this.deadline >= IDLE_FRAME_MS
          ? now + IDLE_FRAME_MS
          : this.deadline + IDLE_FRAME_MS;
      elapsed = this.lastDrawn === null ? 0 : Math.max(0, now - this.lastDrawn);
    }
    this.forced = false;
    this.lastDrawn = now;
    return elapsed;
  }

  /** 캔버스가 지워졌을 때(크기 변경 등) 다음 콜백에서 바로 그린다. */
  redraw(): void {
    this.forced = true;
  }

  /** 루프가 멈췄다 다시 돌 때: 멈춰 있던 시간은 버린다. */
  reset(): void {
    this.lastFrame = null;
    this.lastDrawn = null;
    this.deadline = null;
    this.forced = false;
  }
}

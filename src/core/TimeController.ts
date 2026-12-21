export interface TimeStepResult {
  realDt: number;
  simDt: number;
  inHitStop: boolean;
  effectiveScale: number;
}

/**
 * Bullet-time, manual freeze, 70ms Hit-Stop freeze, and frame-step controller.
 */
export class TimeController {
  public userScale = 1.0;
  public autoScale = 1.0;
  public frozen = false;
  public simTime = 0;
  public realTime = 0;

  private hitStopTimer = 0;
  private stepPending = false;
  private lastResult: TimeStepResult = {
    realDt: 0.016,
    simDt: 0.016,
    inHitStop: false,
    effectiveScale: 1.0
  };

  public setUserScale(scale: number): void {
    this.userScale = Math.max(0.0, Math.min(2.0, scale));
  }

  public setAutoScale(scale: number): void {
    this.autoScale = Math.max(0.0, Math.min(2.0, scale));
  }

  public toggleFreeze(): boolean {
    this.frozen = !this.frozen;
    return this.frozen;
  }

  public setFrozen(value: boolean): void {
    this.frozen = value;
  }

  public triggerHitStop(durationSec = 0.07): void {
    this.hitStopTimer = Math.max(this.hitStopTimer, durationSec);
  }

  public requestFrameStep(): void {
    this.stepPending = true;
  }

  public get effectiveScale(): number {
    if (this.frozen || this.hitStopTimer > 0) return 0;
    return Math.max(0, Math.min(2.0, this.userScale * this.autoScale));
  }

  public update(rawDeltaSec: number): TimeStepResult {
    const realDt = Math.max(0.001, Math.min(0.05, rawDeltaSec));
    this.realTime += realDt;

    let inHitStop = false;
    if (this.hitStopTimer > 0) {
      this.hitStopTimer = Math.max(0, this.hitStopTimer - realDt);
      inHitStop = true;
    }

    let simDt = 0;
    let scale = 0;

    if (this.stepPending) {
      this.stepPending = false;
      simDt = 1 / 60;
      scale = 1.0;
    } else if (!this.frozen && !inHitStop) {
      scale = Math.max(0, Math.min(2.0, this.userScale * this.autoScale));
      simDt = realDt * scale;
    }

    this.simTime += simDt;

    this.lastResult.realDt = realDt;
    this.lastResult.simDt = simDt;
    this.lastResult.inHitStop = inHitStop;
    this.lastResult.effectiveScale = scale;
    return this.lastResult;
  }

  public reset(): void {
    this.userScale = 1.0;
    this.autoScale = 1.0;
    this.frozen = false;
    this.hitStopTimer = 0;
    this.stepPending = false;
  }
}

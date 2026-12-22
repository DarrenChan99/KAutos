// Mirrors the Java Action / KActionSet framework (handoff §2.1–§2.3). Times in ms.
export interface SimCtx { t: number; dt: number }

export abstract class SimAction {
  deps: SimAction[] = [];
  done = false;
  disabled = false;
  started = false;
  startT = -1;
  endT = -1;
  constructor(public id: string) {}

  /** Java updateCheckDone(). */
  tick(ctx: SimCtx): boolean {
    if (this.done) return true;
    if (this.disabled) return false;
    if (this.deps.some((d) => !d.done)) return false;
    if (!this.started) {
      this.started = true;
      this.startT = ctx.t;
    }
    if (this.update(ctx)) {
      this.done = true;
      this.endT = ctx.t;
    }
    return this.done;
  }

  protected abstract update(ctx: SimCtx): boolean;
  onStop?(ctx: SimCtx): void;
}

function dependsOnDisabled(a: SimAction, seen = new Set<SimAction>()): boolean {
  if (seen.has(a)) return false;
  seen.add(a);
  return a.deps.some((d) => d.disabled || dependsOnDisabled(d, seen));
}

export function spreadDisabled(children: SimAction[]): void {
  const seen = new Set<SimAction>(); // shared, so the usual case of nothing disabled costs one walk: this runs twice every tick
  if (!children.some((c) => c.disabled || dependsOnDisabled(c, seen))) return;
  for (const c of children) if (!c.disabled && dependsOnDisabled(c)) c.disabled = true;
}

export class SimSet extends SimAction {
  constructor(id: string, public children: SimAction[] = []) {
    super(id);
  }
  protected update(ctx: SimCtx): boolean {
    spreadDisabled(this.children);
    for (const c of this.children) c.tick(ctx);
    spreadDisabled(this.children);
    return this.children.every((c) => c.disabled || c.done);
  }
}

export class PickAction extends SimAction {
  chosen?: "a" | "b";
  constructor(id: string, private choose: (ctx: SimCtx) => "a" | "b", private a: SimSet, private b: SimSet) {
    super(id);
  }
  protected update(ctx: SimCtx): boolean {
    this.chosen ??= this.choose(ctx);
    return (this.chosen === "a" ? this.a : this.b).tick(ctx);
  }
}

export class WaitSim extends SimAction {
  constructor(id: string, private ms: number) {
    super(id);
  }
  protected update(ctx: SimCtx): boolean {
    return ctx.t - this.startT >= this.ms;
  }
}

export class DisableAction extends SimAction {
  constructor(id: string, private target: SimAction) {
    super(id);
  }
  protected update(): boolean {
    this.target.disabled = true;
    return true;
  }
}

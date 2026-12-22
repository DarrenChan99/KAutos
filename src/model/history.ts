export class History<T> {
  private states: T[];
  private i = 0;
  constructor(initial: T, private cap = 100) { this.states = [initial]; }
  get current(): T { return this.states[this.i]!; }
  push(v: T): void {
    this.states = [...this.states.slice(0, this.i + 1), v].slice(-this.cap);
    this.i = this.states.length - 1;
  }
  undo(): T { if (this.canUndo) this.i--; return this.current; }
  each(fn: (v: T) => T): void { this.states = this.states.map(fn); }
  redo(): T { if (this.canRedo) this.i++; return this.current; }
  get canUndo(): boolean { return this.i > 0; }
  get canRedo(): boolean { return this.i < this.states.length - 1; }
}

/** What is on screen: the last entry in the history, or a live change to it (a drag, a path being drawn) that is not an entry yet. */
export class Draft<T> {
  private hist: History<T>;
  shown: T;
  constructor(initial: T, private same: (a: T, b: T) => boolean) { this.hist = new History(initial); this.shown = initial; }

  /** Starts over with something else. */
  reset(v: T): void { this.hist = new History(v); this.shown = v; }
  /** Changes every entry, and what is on screen, without a new entry. */
  each(fn: (v: T) => T): void {
    const { isLive } = this;
    this.hist.each(fn);
    this.shown = isLive ? fn(this.shown) : this.hist.current;
  }

  live(fn: (was: T) => T): void { this.shown = fn(this.shown); }
  /** Commits a live change as one entry, or drops it when it changed nothing. */
  commit(): void {
    if (this.isLive && !this.same(this.shown, this.hist.current)) this.hist.push(this.shown);
    this.shown = this.hist.current;
  }
  /** A live change becomes an entry of its own first. */
  push(fn: (was: T) => T): void {
    this.commit();
    this.live(fn);
    this.commit();
  }
  /** Drops the live change and returns it, or null when there was none. */
  discard(): T | null {
    const lost = this.shown;
    this.shown = this.hist.current;
    return this.same(lost, this.shown) ? null : lost;
  }
  /** Both commit a live change first, so undo takes back all of it and redo can bring it back. */
  undo(): void { this.commit(); this.shown = this.hist.undo(); }
  redo(): void { this.commit(); this.shown = this.hist.redo(); }

  get isLive(): boolean { return this.shown !== this.hist.current; }
  get canUndo(): boolean { return this.hist.canUndo || this.isLive; }
  get canRedo(): boolean { return this.hist.canRedo && !this.isLive; }
}

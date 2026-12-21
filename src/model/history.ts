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
  redo(): T { if (this.canRedo) this.i++; return this.current; }
  get canUndo(): boolean { return this.i > 0; }
  get canRedo(): boolean { return this.i < this.states.length - 1; }
}

import { DEFAULT_FIELD } from "../field/field";
import { toDeg, toRad } from "../field/geom";
import { fixedPart, TEMPLATE_CONSTANTS, type Needs } from "../export/template";
import { samePose } from "../export/fmt";
import { branchNames, LOOK_TIMEOUT_MS } from "../model/project";
import type { Pose, Step, Waypoint } from "../model/types";
import { DEFAULT_INTAKE_POSE, facesFlower, viaPose } from "../sim/build";

/** Why a file can't be imported. */
export class Refusal extends Error {}
const refuse = (line: number, what: string): never => { throw new Refusal(`Line ${line}: ${what}`); };

export const isJava = (text: string): boolean => /\bclass\s+\w+\s+extends\s+KOpMode\b/.test(text);

// ---- text → tokens → members → statements. Only the Java the export writes, and what a person is likely to change in it.

interface Tok { t: "id" | "num" | "str" | "op"; v: string; line: number }
const TOKEN = /(\s+|\/\/.*|\/\*[\s\S]*?\*\/)|("(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*')|((?:\d[\d_]*(?:\.[\d_]*)?|\.\d[\d_]*)(?:[eE][+-]?\d+)?[dDfFlL]?)|([\p{L}_$][\p{L}\w$]*)|(->|\.\.\.|&&|\|\||[=!<>+\-*/]=|::|[-+*/%=<>!?:;,.(){}[\]@&|])/uy;

function tokens(text: string): Tok[] {
  const out: Tok[] = [];
  let line = 1;
  for (TOKEN.lastIndex = 0; TOKEN.lastIndex < text.length;) {
    const at = TOKEN.lastIndex, m = TOKEN.exec(text);
    if (!m) refuse(line, `KAutos can't read ${JSON.stringify(text.slice(at, at + 20).split("\n")[0])}`);
    const [all, , str, num, id] = m!;
    if (m![1] === undefined) out.push({ t: str ? "str" : num ? "num" : id ? "id" : "op", v: all, line });
    line += all.split("\n").length - 1;
  }
  return out;
}

interface Member { name: string; method: boolean; toks: Tok[] }
/** The fields and methods between the class's braces. */
function members(toks: Tok[]): { name: string; line: number; list: Member[] } {
  const at = toks.findIndex((t, i) => t.v === "class" && toks[i + 2]?.v === "extends"), open = toks.findIndex((t, i) => i > at && t.v === "{"), list: Member[] = [];
  let depth = 0, from = open + 1;
  for (let i = open + 1; i < toks.length; i++) {
    const { v, line } = toks[i]!;
    if (v === "}" && depth === 0) {
      if (i > from) refuse(toks[from]!.line, "this isn't finished");
      if (toks[i + 1]) refuse(toks[i + 1]!.line, "there is more after the class ends");
      return { name: toks[at + 1]!.v, line: toks[at]!.line, list };
    }
    if ("([{".includes(v)) depth++;
    if (")]}".includes(v)) depth--;
    if (depth || (v !== ";" && v !== "}")) continue;
    const part = toks.slice(from, i + 1), eq = part.findIndex(t => t.v === "="), paren = part.findIndex(t => t.v === "("), method = paren > 0 && (eq < 0 || paren < eq);
    if (v === "}" && !method) continue; // an array's own brace: the ; is still to come
    const name = part[(method ? paren : eq < 0 ? part.length - 1 : eq) - 1];
    if (!name) refuse(line, "KAutos doesn't know what this is");
    list.push({ name: name!.v, method, toks: part });
    from = i + 1;
  }
  return refuse(toks.at(-1)!.line, "a } is missing");
}

type Expr = { line: number } & (
  | { k: "num"; v: number } | { k: "str"; v: string } | { k: "id"; v: string } | { k: "dot"; o: Expr; f: string }
  | { k: "call"; o: Expr | null; f: string; args: Expr[] } | { k: "new"; f: string; args: Expr[] } | { k: "arr"; items: Expr[] }
  | { k: "lambda"; params: string[]; body: Expr } | { k: "neg"; e: Expr } | { k: "bin"; op: string; a: Expr; b: Expr });
type Call = Extract<Expr, { k: "call" }>;
type Stmt = { line: number } & ({ k: "do"; v: string | null; e: Expr } | { k: "return"; e: Expr } | { k: "each"; v: string; of: Expr; e: Expr });

class Parser {
  private i = 0;
  constructor(private toks: Tok[]) {}
  private get end(): Tok { return { t: "op", v: "the end", line: this.toks.at(-1)?.line ?? 1 }; }
  peek(n = 0): Tok { return this.toks[this.i + n] ?? this.end; }
  get done(): boolean { return this.i >= this.toks.length; }
  is(v: string): boolean { return this.peek().v === v && this.peek().t !== "str"; }
  eat(v: string): boolean { return this.is(v) && !!++this.i; }
  need(v: string): void { if (!this.eat(v)) refuse(this.peek().line, `expected ${v} but found ${this.peek().v}`); }
  id(): string { const t = this.peek(); if (t.t !== "id") refuse(t.line, `expected a name but found ${t.v}`); this.i++; return t.v; }
  /** Things between commas, up to `close`. */
  list(close: string): Expr[] {
    const out: Expr[] = [];
    while (!this.eat(close)) { out.push(this.expr()); if (!this.is(close)) this.need(","); }
    return out;
  }
  expr(): Expr {
    let a = this.product();
    for (let op = this.peek(); this.eat("+") || this.eat("-"); op = this.peek()) a = { k: "bin", op: op.v, a, b: this.product(), line: op.line };
    return a;
  }
  private product(): Expr {
    let a = this.unary();
    for (let op = this.peek(); this.eat("*") || this.eat("/"); op = this.peek()) a = { k: "bin", op: op.v, a, b: this.unary(), line: op.line };
    return a;
  }
  private unary(): Expr {
    const { line } = this.peek();
    if (this.eat("-")) return { k: "neg", e: this.unary(), line };
    let e = this.primary();
    while (this.eat(".")) {
      const at = this.peek().line, f = this.id();
      e = this.eat("(") ? { k: "call", o: e, f, args: this.list(")"), line: at } : { k: "dot", o: e, f, line: at };
    }
    return e;
  }
  private primary(): Expr {
    const t = this.peek(), { line } = t;
    if (t.t === "num") { this.i++; return { k: "num", v: Number(t.v.replace(/_|[dDfFlL]$/g, "")), line }; }
    if (t.t === "str") { this.i++; return { k: "str", v: t.v.slice(1, -1), line }; }
    if (this.eat("{")) return { k: "arr", items: this.list("}"), line };
    if (this.is("(")) {
      let j = 1;
      while (this.peek(j).t === "id" || this.peek(j).v === ",") j++;
      this.i++;
      if (this.peek(j - 1).v === ")" && this.peek(j).v === "->") {
        const params: string[] = [];
        while (!this.eat(")")) { params.push(this.id()); this.eat(","); }
        this.need("->");
        return { k: "lambda", params, body: this.expr(), line };
      }
      const e = this.expr();
      this.need(")");
      return e;
    }
    const f = this.id();
    if (f === "new") {
      const cls = this.id();
      if (this.eat("[")) { this.need("]"); this.need("{"); return { k: "arr", items: this.list("}"), line }; }
      this.need("(");
      const args = this.list(")");
      if (this.is("{")) refuse(this.peek().line, `KAutos can't read code of its own in ${cls}`);
      return { k: "new", f: cls, args, line };
    }
    if (this.eat("->")) return { k: "lambda", params: [f], body: this.expr(), line };
    return this.eat("(") ? { k: "call", o: null, f, args: this.list(")"), line } : { k: "id", v: f, line };
  }
  /** The statements of a method, up to its last brace. */
  statements(): Stmt[] {
    const out: Stmt[] = [];
    while (!this.is("}") && !this.done) {
      const t = this.peek(), { line } = t;
      if (this.eat("for")) {
        this.need("("); this.id();
        const v = this.id();
        this.need(":");
        const of = this.expr();
        this.need(")");
        const block = this.eat("{"), e = this.expr();
        this.need(";");
        if (block) this.need("}");
        out.push({ k: "each", v, of, e, line });
      } else if (this.eat("return")) { out.push({ k: "return", e: this.expr(), line }); this.need(";"); }
      else if (["if", "while", "do", "try", "switch"].includes(t.v)) refuse(line, `KAutos can't read ${t.v} in the chart. Use a branch action, such as PickByHiveAction`);
      else {
        let v: string | null = null;
        this.eat("final");
        if (this.peek().t === "id" && this.peek(1).t === "id" && t.v !== "new") { this.id(); v = this.id(); this.need("="); }
        out.push({ k: "do", v, e: this.expr(), line });
        this.need(";");
      }
    }
    return out;
  }
}

/** An expression as Java, to compare it and to show it. */
function show(e: Expr): string {
  const all = (list: Expr[]) => list.map(show).join(", ");
  switch (e.k) {
    case "num": return String(e.v);
    case "str": return `"${e.v}"`;
    case "id": return e.v;
    case "dot": return `${show(e.o)}.${e.f}`;
    case "call": return `${e.o ? `${show(e.o)}.` : ""}${e.f}(${all(e.args)})`;
    case "new": return `new ${e.f}(${all(e.args)})`;
    case "arr": return `{${all(e.items)}}`;
    case "lambda": return `(${e.params.join(", ")}) -> ${show(e.body)}`;
    case "neg": return `-${show(e.e)}`;
    case "bin": return `${show(e.a)} ${e.op} ${show(e.b)}`;
  }
}
const short = (e: Expr): string => { const s = show(e); return s.length > 70 ? `${s.slice(0, 67)}…` : s; };
const unknown = (e: Expr): never => refuse(e.line, `KAutos doesn't know ${short(e)}`);

// ---- what the Java says

/** A step as in a .json file. */
interface Made { name: string; kind: Step["kind"]; params: Record<string, unknown>; after?: unknown; children?: Made[]; branches?: { a: Made[]; b: Made[] } }
interface Named extends Pose { pose?: string }
const tidy = (n: number): number => Math.round(n * 1e6) / 1e6 || 0;

class Reader {
  readonly needs: Needs = { followPath: false, goTo: false, flower: false, flowerForward: false, spinUp: false };
  readonly lines = new Map<string, number>(); // step → its line
  readonly called = new Set<string>();
  private busy = new Set<Expr>();
  constructor(private consts: Map<string, Expr>, private charts: Map<string, Member>) {}

  constant(name: string, line: number): Expr { return this.consts.get(name) ?? refuse(line, `there is no ${name} at the top of the file`); }

  /** What a constant stands for, and never itself. */
  private through<T>(e: Expr & { k: "id" }, read: (e: Expr) => T): T {
    const to = this.constant(e.v, e.line);
    if (this.busy.has(to)) refuse(e.line, `${e.v} is worked out from itself`);
    this.busy.add(to);
    try { return read(to); } finally { this.busy.delete(to); }
  }

  num(e: Expr): number {
    const n = this.value(e);
    return Number.isFinite(n) ? n : refuse(e.line, `${short(e)} isn't a number`);
  }
  private value(e: Expr): number {
    switch (e.k) {
      case "num": return e.v;
      case "neg": return -this.num(e.e);
      case "bin": { const a = this.num(e.a), b = this.num(e.b); return e.op === "+" ? a + b : e.op === "-" ? a - b : e.op === "*" ? a * b : a / b; }
      case "id": return this.through(e, x => this.num(x));
      case "dot": return show(e) === "Math.PI" ? Math.PI : unknown(e);
      case "call": {
        const [arg, more] = e.args;
        if (e.o && arg && !more && show(e.o) === "Math" && (e.f === "toRadians" || e.f === "toDegrees")) return (e.f === "toRadians" ? toRad : toDeg)(this.num(arg));
        if (e.o && !arg && ["getX", "getY", "getTheta"].includes(e.f)) { const { x, y, deg } = this.pose(e.o); return e.f === "getX" ? x : e.f === "getY" ? y : toRad(deg); }
        return unknown(e);
      }
      default: return unknown(e);
    }
  }
  /** `pose`: the name it was given by. */
  pose(e: Expr): Named {
    if (e.k === "id") { const { x, y, deg } = this.through(e, to => this.pose(to)); return { x, y, deg, pose: e.v }; }
    if (e.k !== "new" || e.f !== "Position" || e.args.length !== 3) return refuse(e.line, `${short(e)} isn't a position. Use a named one or new Position(x, y, Math.toRadians(degrees))`);
    return this.xyDeg(e.args, true);
  }
  private xyDeg([x, y, turn]: Expr[], radians: boolean): Pose {
    const n = this.num(turn!);
    return { x: tidy(this.num(x!)), y: tidy(this.num(y!)), deg: tidy(radians ? toDeg(n) : n) };
  }
  private path(e: Expr): Named[] {
    if (e.k === "arr") return e.items.map(x => this.pose(x));
    if (e.k === "id" && this.constant(e.v, e.line).k === "arr") return this.through(e, to => this.path(to));
    return [this.pose(e)];
  }
  /** The part after the dot, such as A in Cell.A. */
  private choice<T extends string>(e: Expr | undefined, of: string, all: T[], line: number): T {
    const v = e?.k === "dot" && show(e.o) === of ? all.find(a => a === e.f) : undefined;
    return v ?? refuse(e?.line ?? line, `expected ${all.map(a => `${of}.${a}`).join(" or ")}${e ? `, not ${short(e)}` : ""}`);
  }
  private args(e: { args: Expr[]; line: number }, want: string, ...known: (string | null)[]): Expr[] {
    if (e.args.length !== known.length || known.some((k, i) => k !== null && show(e.args[i]!) !== k)) refuse(e.line, `expected ${want}`);
    return e.args;
  }
  private side(e: Expr): "front" | "back" {
    if (e.k !== "call" || !e.o || show(e.o) !== "intake" || e.f !== "getModule") return refuse(e.line, `expected intake.getModule(IntakeSide.BACK) or FRONT, not ${short(e)}`);
    return this.choice(e.args[0], "IntakeSide", ["FRONT", "BACK"], e.line).toLowerCase() as "front" | "back";
  }

  // ---- a list of steps

  /** `set`: the variable the steps are added to. `start`: the one the first steps wait for, at the top level. */
  private list(body: Stmt[], set: string, start: string | null): Made[] {
    interface Var { step?: Made; push?: { forward: boolean; flower?: Made }; stopped?: boolean }
    const vars = new Map<string, Var>(), rows: { step: Made; deps: Set<string>; line: number }[] = [], setters = new Map<Made, Set<string>>();
    const varOf = (e: Expr): Var => (e.k === "id" && vars.get(e.v)) || refuse(e.line, `there is no action ${short(e)} above this line`);
    const name = (v: string, line: number, it: Var) => { if (vars.has(v) || v === set || v === start) refuse(line, `the variable ${v} is there twice`); vars.set(v, it); };

    const add = (e: Call, v: string | null) => {
      const [into, called, action, ...waits] = e.args;
      if (!into || !called || !action) return refuse(e.line, "expected add(set, name, action, what it waits for...)");
      if (show(into) !== set) refuse(into.line, `expected ${set}, the set of this method, not ${short(into)}`);
      if (called.k !== "str") return refuse(called.line, "the name of a step must be a text");
      if (start && !waits.length) refuse(e.line, `"${called.v}" waits for nothing. Have it wait for ${start}`);
      const from = waits.filter(w => !(start && w.k === "id" && w.v === start));

      if (action.k === "new" && action.f === "IntakeStop") {
        const it = varOf(this.args(action, "new IntakeStop(intake)", null)[0]!), step = it.step;
        if (step?.kind !== "intake") return refuse(action.line, "IntakeStop needs an intake from this method");
        if (it.stopped) refuse(e.line, `${step.name} is stopped twice`);
        const after = from.length === 1 ? varOf(from[0]!).step : undefined;
        if (!after) return refuse(e.line, `KAutos can only stop ${step.name} after exactly one step`);
        it.stopped = true;
        step.params.stopAfter = after.name;
        if (v) name(v, e.line, {});
        return;
      }

      // Setters can hang on the action too: goTo(A).setTimeoutMs(500).
      const chain: Call[] = [];
      let base = action;
      while (base.k === "call" && base.o && show(base.o) !== "CheckHiveStateAction") { chain.unshift(base); base = base.o; }
      const step: Made = { name: called.v, kind: "wait", params: {} };
      this.lines.set(step.name, e.line);
      Object.assign(step, this.action(base, x => {
        const it = varOf(x);
        if (!it.push || it.push.flower) return refuse(x.line, `${short(x)} isn't a push of its own into a Flower`);
        it.push.flower = step;
        return it.push.forward;
      }));
      if (step.kind === "pickByHive" || step.kind === "pickBySide") {
        const usual = branchNames({ kind: step.kind, name: step.name }); // these follow the step when it is renamed
        for (const k of ["a", "b"] as const) if (step.params[`${k}Name`] === usual[k]) delete step.params[`${k}Name`];
      }
      setters.set(step, new Set());
      for (const c of chain) this.setter(step, c, setters.get(step)!);

      const deps = new Set<string>();
      for (const w of from) {
        if (w.k === "call" && w.o && w.f === "getFeedTime" && !w.args.length) {
          const shot = varOf(w.o).step;
          if (shot?.kind !== "shoot") return refuse(w.line, `${short(w.o)} isn't a shot`);
          if (step.kind !== "drive") refuse(w.line, `only a drive can wait for ${short(w)}. Have ${step.name} wait for ${short(w.o)}`);
          step.params.afterFeed = true;
          deps.add(shot.name);
          continue;
        }
        const it = varOf(w), to = it.step ?? it.push?.flower;
        if (!to) return refuse(w.line, `nothing can wait for ${short(w)}`);
        if (it.push) {
          if (step.kind !== "look") refuse(w.line, `only a look can wait for ${short(w)}`);
          step.params.whileParked = true;
        }
        deps.add(to.name);
      }
      if (step.params.afterFeed) for (const w of from) if (w.k === "id" && varOf(w).step?.kind === "shoot") refuse(w.line, `${step.name} waits for the feed of one shot, so it can't wait for all of ${short(w)}. Use ${short(w)}.getFeedTime()`);
      if (step.params.whileParked) for (const w of from) {
        const s = varOf(w).step;
        if (s?.kind === "flower" && s.params.follower) refuse(w.line, "KAutos can't have a look wait for one Flower pickup and for the push into another");
      }
      rows.push({ step, deps, line: e.line });
      if (v) name(v, e.line, { step });
    };

    for (const s of body) {
      if (s.k === "return") refuse(s.line, "only the set can be returned, on the last line");
      else if (s.k === "each") {
        const { e } = s, step = e.k === "call" && e.o ? varOf(e.o).step : undefined;
        if (e.k !== "call" || e.f !== "addPosition" || step?.kind !== "drive" || e.args.length !== 1 || show(e.args[0]!) !== s.v) return unknown(e);
        (step.params.waypoints as Named[]).push(...this.path(s.of));
      } else {
        const { e, v } = s;
        if (e.k !== "call") unknown(e);
        else if (!e.o && e.f === "add") add(e, v);
        else if (!e.o && v && (e.f === "newFlowerPushIn" || e.f === "newFlowerPushInForward")) name(v, s.line, { push: { forward: e.f.endsWith("Forward") } });
        else if (e.o && !v) {
          let root: Expr = e.o;
          const chain: Call[] = [e];
          while (root.k === "call" && root.o) { chain.unshift(root); root = root.o; }
          const { step } = varOf(root);
          if (!step) return unknown(e);
          if (chain[0]!.f === "getGoToFlower" && step.kind === "flower" && !step.params.follower) chain.shift();
          for (const c of chain) this.setter(step, c, setters.get(step)!);
        } else unknown(e);
      }
    }

    for (const [v, it] of vars) if (it.push && !it.push.flower) refuse(body[0]!.line, `no Flower pickup uses ${v}`);
    for (const { step, line } of rows) {
      if (step.kind === "intake" && step.params.stopAfter === undefined && step.params.timeMs === undefined) refuse(line, `nothing stops ${step.name}. Give it a time or add an IntakeStop`);
      if (step.kind === "shoot" && !step.params.target) refuse(line, `${step.name} needs setTargetPoint(ShooterConfig.targetPoint(Cell.A)) or Cell.B`);
      if (step.kind === "drive" && !(step.params.waypoints as unknown[]).length) refuse(line, `${step.name} goes nowhere. Give it a path`);
      const missing = step.kind === "drive" && step.params.follower !== "followPath" ? ["setFinalSearchRadiusMM", "setFinalAngleLockingThresholdDeg"].find(f => !setters.get(step)!.has(f)) : undefined;
      if (missing) refuse(line, `${step.name} needs ${missing}`);
    }
    const same = (a: Set<string>, b: Set<string>) => a.size === b.size && [...a].every(x => b.has(x));
    rows.forEach(({ step, deps }, i) => {
      const prev = rows[i - 1];
      step.after = prev && same(deps, new Set([prev.step.name])) || (!prev && !deps.size) ? { mode: "prev" }
        : prev && same(deps, prev.deps) ? { mode: "withPrev" } : deps.size ? { mode: "custom", ids: [...deps] } : { mode: "none" };
    });
    return rows.map(r => r.step);
  }

  /** The kind of step an action makes. `parked`: finds a push that has a variable, and says if it goes forward. */
  private action(e: Expr, parked: (e: Expr) => boolean): Pick<Made, "kind" | "params"> & Partial<Made> {
    const at = e.line;
    if (e.k === "call" && !e.o) {
      if (e.f === "goTo") {
        this.needs.goTo = this.needs.followPath = true;
        return { kind: "drive", params: { follower: "followPath", waypoints: e.args.flatMap(a => this.path(a)) } };
      }
      if (e.f === "spinUp") {
        const [cell, from] = this.args(e, "spinUp(Cell.A, position)", null, null), { x, y, deg } = this.pose(from!);
        this.needs.spinUp = true;
        return { kind: "spinUp", params: { cell: this.choice(cell, "Cell", ["A", "B"], at), pose: { x, y, deg } } };
      }
      if (e.f === "newFlowerPickup") {
        const [before, spot, time, only, push] = this.args(e, "newFlowerPickup(before, spot, time, flower side only, push in)", null, null, null, null, null) as [Expr, Expr, Expr, Expr, Expr];
        this.needs.followPath = this.needs.flower = true;
        const forward = push.k === "id" ? parked(push) : show(push) === "newFlowerPushInForward()" || show(push) === "newFlowerPushIn()" ? show(push).includes("Forward") : unknown(push);
        this.needs.flowerForward ||= forward;
        const made = this.flower(spot, time, only), via = this.pose(before);
        Object.assign(made.params, { follower: "followPath" });
        const step = { kind: "flower", name: "", id: "", after: { mode: "none" }, params: made.params } as unknown as Extract<Step, { kind: "flower" }>;
        if (!samePose(viaPose(step), via)) made.params.via = { x: via.x, y: via.y, deg: via.deg };
        if (facesFlower({ field: DEFAULT_FIELD } as Parameters<typeof facesFlower>[0], step) !== forward) refuse(push.line, `from this position the robot goes ${forward ? "backward" : "forward"} into the Flower, so use newFlowerPushIn${forward ? "" : "Forward"}()`);
        return made;
      }
      if (!e.args.length && this.charts.has(e.f)) return { kind: "section", params: {}, children: this.chart(e.f, at) };
      return unknown(e);
    }
    if (e.k === "call" && show(e.o!) === "CheckHiveStateAction" && e.f === "untilKnown") {
      const [cell, time] = this.args(e, "CheckHiveStateAction.untilKnown(Cell.A, time)", null, null), ms = this.num(time!);
      return { kind: "look", params: { cell: this.choice(cell, "Cell", ["A", "B"], at), ...(ms !== LOOK_TIMEOUT_MS && { timeoutMs: ms }) } };
    }
    if (e.k !== "new") return unknown(e);
    switch (e.f) {
      case "FollowPathAction":
        this.args(e, "new FollowPathAction(follower)", "follower");
        this.needs.followPath = true;
        return { kind: "drive", params: { follower: "followPath", waypoints: [] } };
      case "AdaptivePurePursuitAction": case "PurePursuitAction":
        this.args(e, `new ${e.f}(driveTrain)`, "driveTrain");
        return { kind: "drive", params: { follower: e.f === "PurePursuitAction" ? "legacy" : "adaptive", waypoints: [] } };
      case "ShootAllAction":
        this.args(e, "new ShootAllAction(turret, stopper, intake, shooter, shooterRun, turretAutoAlign)", "turret", "stopper", "intake", "shooter", "shooterRun", "turretAutoAlign");
        return { kind: "shoot", params: {} };
      case "IntakeFullAction": {
        const [, side, time] = this.args(e, "new IntakeFullAction(stopper, intake, time, IntakeConfig.intakePower)", "stopper", null, null, "IntakeConfig.intakePower") as [Expr, Expr, Expr], ms = this.num(time);
        return { kind: "intake", params: { side: show(side) === "intake" ? "both" : this.side(side), ...(ms !== 1_000_000 && { timeMs: ms }) } }; // that long: until something stops it
      }
      case "FullFlowerAction": {
        const [, , time, , , , spot, only] = this.args(e, "new FullFlowerAction(stopper, intake, time, IntakeConfig.intakePower, flowerMech, driveTrain, position, flower side only)",
          "stopper", "intake", null, "IntakeConfig.intakePower", "flowerMech", "driveTrain", null, null) as Expr[];
        return this.flower(spot!, time!, only!);
      }
      case "IntakeModuleLower": case "IntakeModuleRaise":
        return { kind: "pivot", params: { side: this.side(this.args(e, `new ${e.f}(intake.getModule(IntakeSide.BACK))`, null)[0]!), pos: e.f === "IntakeModuleLower" ? "down" : "up" } };
      case "WaitAction": return { kind: "wait", params: { ms: this.num(this.args(e, "new WaitAction(time)", null)[0]!) } };
      case "KServoAutoAction": {
        const [, pos, before, after] = e.args.length === 2 ? this.args(e, "", "flowerMech.getServo()", null) : this.args(e, "new KServoAutoAction(flowerMech.getServo(), FlowerMech.DOWN_POS, wait before, wait after)", "flowerMech.getServo()", null, null, null);
        return { kind: "arm", params: { pos: this.choice(pos, "FlowerMech", ["UP_POS", "HOVER_POS", "DOWN_POS"], at).replace("_POS", ""), ...(before && { waitBeforeMs: this.num(before), waitAfterMs: this.num(after!) }) } };
      }
      case "PickByHiveAction": case "PickBySideAction": {
        const hive = e.f === "PickByHiveAction", args = this.args(e, hive ? "new PickByHiveAction(Cell.A, whenUp(), whenDown())" : "new PickBySideAction(lowY(), highY())", ...(hive ? [null, null, null] : [null, null]));
        const [a, b] = args.slice(-2).map(x => x.k === "call" && !x.o && !x.args.length && this.charts.has(x.f) ? { name: x.f, steps: this.chart(x.f, x.line) } : refuse(x.line, `expected a method of the chart, not ${short(x)}`));
        return { kind: hive ? "pickByHive" : "pickBySide", params: { ...(hive && { cell: this.choice(args[0], "Cell", ["A", "B"], at) }), aName: a!.name, bName: b!.name }, branches: { a: a!.steps, b: b!.steps } };
      }
      default: return unknown(e);
    }
  }

  private flower(spot: Expr, time: Expr, only: Expr): { kind: "flower"; params: Record<string, unknown> } {
    const { x, y, deg } = this.pose(spot), far = (n: 1 | 2) => Math.hypot(DEFAULT_INTAKE_POSE[n].x - x, DEFAULT_INTAKE_POSE[n].y - y), flower = far(1) <= far(2) ? 1 : 2;
    if (show(only) !== "true" && show(only) !== "false") refuse(only.line, `expected true or false, not ${short(only)}`);
    return { kind: "flower", params: { flower, intakeTimeMs: this.num(time), flowerSideOnly: show(only) === "true", ...(!samePose(DEFAULT_INTAKE_POSE[flower], { x, y, deg }) && { intakePose: { x, y, deg } }) } };
  }

  private setter(step: Made, c: Call, seen: Set<string>): void {
    const { params: q } = step, one = () => c.args.length === 1 ? c.args[0]! : refuse(c.line, `${c.f} needs one value`), points = q.waypoints as Waypoint[], path = q.follower === "followPath";
    const drive = step.kind === "drive";
    seen.add(c.f);
    if (step.kind === "shoot" && c.f === "setTargetPoint") {
      const to = one(), old = ({ "ShooterConfig.TARGET_POINT_1": "A", "ShooterConfig.TARGET_POINT_2": "B" } as Record<string, string>)[show(to)];
      q.target = old ?? (to.k === "call" && to.o && show(to.o) === "ShooterConfig" && to.f === "targetPoint" ? this.choice(to.args[0], "Cell", ["A", "B"], to.line) : unknown(to));
    } else if (step.kind === "shoot" && c.f === "setShooterReadyTimeoutMs") q.readyTimeoutMs = this.num(one());
    else if (step.kind === "shoot" && c.f === "setShootTimeMs") q.shootTimeMs = this.num(one());
    else if (step.kind === "shoot" && c.f === "setRaiseIntake" && c.args.length) {
      const sides = new Set(c.args.map(a => this.choice(a, "IntakeSide", ["FRONT", "BACK"], c.line)));
      q.raise = sides.size > 1 ? "both" : [...sides][0]!.toLowerCase();
    } else if (drive && path && c.f === "setSpeedScale") q.speed = this.num(one());
    else if (step.kind === "look" && c.f === "setKnownEndsOnTip" && show(one()) === "false") return;
    else if ((drive && !path || step.kind === "flower" && !path) && c.f === "setPlanStartPosition") { const { x, y, deg } = this.pose(one()); q.planStart = { x, y, deg }; }
    else if (drive && c.f === (path ? "addPoint" : "addPosition") && c.args.length === 3) points.push(this.xyDeg(c.args, false));
    else if (drive && !path && c.f === "addPosition") points.push(this.pose(one()));
    else if (drive && c.f === (path ? "setTimeoutMs" : "setMaxTimeOutMS")) q.timeoutMs = this.num(one());
    else if (drive && !path && c.f === "setFinalSearchRadiusMM") q.finalRadiusMm = this.num(one());
    else if (drive && !path && c.f === "setFinalAngleLockingThresholdDeg") q.angleLockDeg = this.num(one());
    else if (drive && path && c.f === "setPath" && !points.length) points.push(...this.curve(one()));
    else refuse(c.line, `KAutos doesn't know ${c.f} on ${step.name}`);
  }

  /** The points of robot -> Path.from(robot).bezierTo(…)… The follower's headings run the other way from ours. */
  private curve(e: Expr): Waypoint[] {
    if (e.k !== "lambda" || e.params.length !== 1) return unknown(e);
    const calls: Call[] = [], out: Waypoint[] = [];
    let root = e.body;
    while (root.k === "call" && root.o && show(root) !== `Path.from(${e.params[0]})`) { calls.unshift(root); root = root.o; }
    if (show(root) !== `Path.from(${e.params[0]})`) return unknown(root);
    /** In KalipsoFrame.toPedro(…), which takes our own numbers. */
    const pose = (x: Expr): Named => x.k === "call" && x.o && show(x.o) === "KalipsoFrame" && x.f === "toPedro"
      ? x.args.length === 3 ? this.xyDeg(x.args, true) : x.args.length === 1 ? this.pose(x.args[0]!) : unknown(x) : unknown(x);
    const spot = (x: Expr): Named => x.k === "call" && x.o && x.f === "position" && !x.args.length ? pose(x.o) : unknown(x);
    const facing = (x: Expr): number => x.k === "dot" && x.f === "heading" ? pose(x.o).deg : tidy(-toDeg(this.num(x)));
    for (const c of calls) {
      const [first, ...rest] = c.args;
      if (!first || !rest.length) return unknown(c);
      if (c.f === "waypoints") {
        if (show(first) !== "DriveConstants.FOLLOWER.lookahead") unknown(first);
        out.push(...rest.map(pose));
        continue;
      }
      const curve = ({ lineTo: undefined, bezierTo: "bezier", splineTo: "spline" } as const)[c.f as "lineTo"], known = ["lineTo", "bezierTo", "splineTo"].includes(c.f);
      if (!known) refuse(c.line, `KAutos doesn't know ${c.f} in a path`);
      const w: Waypoint = spot(rest.pop()!), h = show(first);
      if (h === "Heading.tangent()") w.heading = "tangent";
      else if (h === "Heading.tangent().plus(Math.PI)") w.heading = "reverse";
      else {
        const fixed = first.k === "lambda" && first.params.length === 3, to = first.k === "lambda" ? first.body : first.k === "call" && first.f === "linearTo" && first.o && show(first.o) === "Heading" ? first.args[0]! : unknown(first);
        const deg = facing(to);
        if (fixed) w.heading = "constant";
        if (!samePose({ ...w, deg }, w)) delete w.pose; // a named one has a heading of its own
        w.deg = deg;
      }
      if (curve) { w.curve = curve; if (rest.length) w.bends = rest.map(b => { const { x, y } = spot(b); return { x, y }; }); }
      else if (rest.length) refuse(c.line, "a line goes to one point");
      if (!curve && !w.heading) refuse(c.line, "KAutos has no line that turns on the way. Use waypoints, or a fixed heading");
      out.push(w);
    }
    return out;
  }

  // ---- the methods

  private body(m: Member): { params: Tok[]; body: Stmt[] } {
    const open = m.toks.findIndex(t => t.v === "("), brace = m.toks.findIndex(t => t.v === "{");
    return { params: m.toks.slice(open + 1, m.toks.findIndex(t => t.v === ")")), body: new Parser(m.toks.slice(brace + 1)).statements() };
  }
  main(m: Member): Made[] {
    const { params, body } = this.body(m);
    if (params.length !== 2 || params[0]!.v !== "Action") refuse(m.toks[0]!.line, "expected buildAuto(Action delayBeforeStart)");
    return this.list(body, "auto", params[1]!.v);
  }
  private chart(name: string, line: number): Made[] {
    if (this.called.has(name)) refuse(line, `${name}() is used twice, and KAutos needs a method for each place`);
    this.called.add(name);
    const m = this.charts.get(name)!, { params, body } = this.body(m), [first, second] = body, last = body.at(-1), at = m.toks[0]!.line;
    if (params.length) refuse(at, `${name} can't take values`);
    if (first?.k !== "do" || !first.v || show(first.e) !== "new KActionSet()") return refuse(first?.line ?? at, `${name} must start with KActionSet set = new KActionSet();`);
    if (last?.k !== "return" || show(last.e) !== first.v) return refuse(last?.line ?? at, `${name} must end with return ${first.v};`);
    const titled = second?.k === "do" && !second.v && second.e.k === "call" && second.e.o && show(second.e.o) === first.v && second.e.f === "setName";
    return this.list(body.slice(titled ? 2 : 1, -1), first.v, null);
  }
}

/** Without what a text says: only logs and the names on the Driver Station have those. */
const plain = (m: Member): string => m.toks.map(t => t.t === "str" ? '""' : t.v).join(" ");
const FIXED = (needs: Needs): Member[] => members(tokens(`class X extends KOpMode {${fixedPart("X", needs)}`)).list;
const ALL: Needs = { followPath: true, goTo: true, flower: true, flowerForward: true, spinUp: true }, NONE: Needs = { followPath: false, goTo: false, flower: false, flowerForward: false, spinUp: false };

/** The file of an auto, from Java in the shape KAutos writes. `lineOf`: where a step is. */
export function readJava(text: string): { file: unknown; lineOf: (step: string) => number | undefined } {
  const { name, line, list } = members(tokens(text)), consts = new Map<string, Expr>(), charts = new Map<string, Member>(), fixed: Member[] = [];
  const known = new Map<string, Set<string>>();
  for (const m of [...FIXED(ALL), ...FIXED(NONE)]) known.set(m.name, (known.get(m.name) ?? new Set()).add(plain(m)));
  let main: Member | undefined;
  const seen = new Set<string>();
  for (const m of list) {
    const at = m.toks[0]!.line, head = m.toks.slice(0, m.toks.findIndex(t => t.v === (m.method ? "(" : "="))).map(t => t.v);
    if (seen.has(m.name)) refuse(at, `${m.name} is there twice`);
    seen.add(m.name);
    if (known.has(m.name)) {
      if (!known.get(m.name)!.has(plain(m))) refuse(at, `${m.name} isn't as KAutos writes it. Undo the changes in the "Don't edit" part, or export the auto again`);
      fixed.push(m);
    } else if (m.method && m.name === "buildAuto") main = m;
    else if (m.method && head.at(-2) === "KActionSet") charts.set(m.name, m);
    else if (!m.method && head.includes("static") && head.includes("final") && m.toks.some(t => t.v === "=")) {
      const p = new Parser(m.toks.slice(m.toks.findIndex(t => t.v === "=") + 1));
      consts.set(m.name, p.expr());
      p.need(";");
    } else refuse(at, `KAutos doesn't know ${m.name}`);
  }
  if (!main) return refuse(line, "there is no buildAuto. KAutos can only read Java in the shape it exports. For other autos, use the agent prompt that brings an auto into KAutos");

  const r = new Reader(consts, charts), steps = r.main(main);
  const unused = [...charts.values()].find(m => !r.called.has(m.name));
  if (unused) refuse(unused.toks[0]!.line, `nothing uses ${unused.name}()`);
  for (const need of FIXED(r.needs)) {
    const has = fixed.find(m => m.name === need.name);
    if (!has || (r.needs.followPath && plain(has) !== plain(need))) refuse(has?.toks[0]!.line ?? line, `${need.name} is missing something this auto needs. Copy the "Don't edit" part from an auto that KAutos exported with the same kinds of steps`);
  }

  const top = (n: string) => r.constant(n, line), at = (n: string) => { const { x, y, deg } = r.pose(top(n)); return { x, y, deg }; };
  const alliance = show(top("ALLIANCE")).replace("AllianceColor.", "");
  if (alliance !== "RED" && alliance !== "BLUE") refuse(top("ALLIANCE").line, "ALLIANCE must be AllianceColor.RED or AllianceColor.BLUE");
  const poses = [...consts].filter(([n, e]) => !TEMPLATE_CONSTANTS.includes(n) && isPose(e, consts)).map(([n]) => ({ name: n, ...at(n) }));
  return {
    lineOf: step => r.lines.get(step),
    file: { app: "kautos", version: 1, project: {
      name, alliance, start: at("ROBOT_START_POS"), park: at("PARK_POSITION"), poses, steps,
      startDelayMs: r.num(top("START_DELAY_MS")), forceParkMsLeft: r.num(top("FORCE_PARK_MS_LEFT")),
    } },
  };
}

function isPose(e: Expr, consts: Map<string, Expr>, depth = 0): boolean {
  const to = e.k === "id" && depth < 20 ? consts.get(e.v) : undefined;
  return to ? isPose(to, consts, depth + 1) : e.k === "new" && e.f === "Position";
}

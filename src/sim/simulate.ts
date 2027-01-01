import type { Pose, Project } from "../model/types";
import { toDeg, wrapDeg, type Vec } from "../field/geom";
import { build, type HivePick, type SimOptions } from "./build";
import { World, type Launch, type Mech, type SimEvent } from "./world";

export interface Frame { t: number; x: number; y: number; deg: number; held: number; up: "A" | "B"; count: number; need: number; tips: number; front: Mech["front"]; back: Mech["back"]; arm: Mech["arm"] }
/** `start` is −1 for a disabled step that never started (then `disabled: true`, `end: null`). `timedOut`: when a drive or a flower gave up its path. */
export interface Span { stepId: string; start: number; end: number | null; timedOut?: number; cut?: boolean; disabled?: boolean }
export interface SimResult {
  frames: Frame[];                      // one per tick, t = 0, 20, …, 30000
  spans: Map<string, Span>;             // every step and generated id that started, plus disabled steps
  events: SimEvent[];
  launches: Launch[];                   // every ball shot, in the order they left
  driveStarts: Map<string, Pose>;       // drive and flower step id (and forcePark) → pose where its path starts (deg)
  trails: Map<string, Vec[]>;           // drive and flower step id (and forcePark) → driven points
  aims: Map<string, "A" | "B">;         // shoot step id → the Cell it aims at
  feeds: Map<string, number>;           // shoot step id → when it starts to feed
  chosen: Map<string, "a" | "b">;       // branch step id → chosen side
  picks: Map<string, HivePick>;         // pickByHive step id → why it chose that side
  mainDoneT: number | null; forceParkT: number; score: ReturnType<World["score"]>;
}

const TICK_MS = 20, END_MS = 30000;

export function simulate(p: Project, opts: SimOptions = {}): SimResult {
  const world = new World(p);
  const b = build(p, world, opts);
  const forceParkT = END_MS - p.forceParkMsLeft;
  const frames: Frame[] = [];
  const cut = new Set<string>();
  let parking = false;

  for (let t = 0; t <= END_MS; t += TICK_MS) {
    const ctx = { t, dt: TICK_MS };
    world.land(t); // before the steps, so a shot's last ball is in as the shot ends
    if (t < forceParkT) b.main.tick(ctx);
    else {
      if (!parking) {
        parking = true;
        for (const a of b.actions) if (a.started && !a.done) cut.add(a.id);
        world.mech.front.running = world.mech.back.running = false;
      }
      world.endCutShots(t, t === END_MS);
      b.forcePark.tick(ctx);
    }
    world.coast(TICK_MS);
    world.collect(t, b.intakeId());
    const { x, y, theta } = world.pose, h = world.hive;
    frames.push({ t, x, y, deg: wrapDeg(toDeg(theta)), held: world.held, up: h.up, count: h.count, need: h.need, tips: h.tips, front: { ...world.mech.front }, back: { ...world.mech.back }, arm: world.mech.arm });
  }

  const spans = new Map<string, Span>();
  for (const a of b.actions) {
    if (a.started) {
      const span: Span = { stepId: a.id, start: a.startT, end: a.done ? a.endT : cut.has(a.id) ? forceParkT : null };
      const gaveUp = b.timedOut.get(a.id);
      if (gaveUp !== undefined) span.timedOut = gaveUp;
      if (cut.has(a.id)) span.cut = true;
      spans.set(a.id, span);
    } else if (a.disabled) spans.set(a.id, { stepId: a.id, start: -1, end: null, disabled: true });
  }

  return {
    frames, spans, events: world.events, launches: world.launches, driveStarts: b.driveStarts, trails: b.trails, aims: b.aims, feeds: b.feeds,
    chosen: new Map(b.picks.filter(k => k.chosen).map(k => [k.id, k.chosen!])), picks: b.hivePicks,
    mainDoneT: b.main.done ? b.main.endT : null, forceParkT, score: world.score(),
  };
}

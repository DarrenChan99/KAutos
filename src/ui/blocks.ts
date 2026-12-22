import { walk } from "../model/project";
import type { Project, Step } from "../model/types";
import type { SimResult, Span } from "../sim/simulate";
import { SETTLE_MS, stayMs, TIP_MS } from "./fieldGeom";
import { tripLabel } from "./labels";

/** Consecutive steps of one trip, in ms. `hit` runs from the first to the last moment a step was cut or timed out. */
export interface Block { trip: number | null; label: string; a: number; b: number; stepIds: string[]; ticks: number[]; hit: [number, number] | null }

/** The steps the run went through, in list order. Containers give way to what is inside them. */
const runOrder = (list: Step[], sim: SimResult): Step[] => list.flatMap(s => {
  if (s.kind === "section") return runOrder(s.children, sim);
  if (s.kind !== "pickByHive" && s.kind !== "pickBySide") return [s];
  const side = sim.chosen.get(s.id);
  return side ? runOrder(s.branches[side], sim) : [];
});

export function timelineBlocks(p: Project, sim: SimResult, tm: Map<string, number | null>): Block[] {
  const endOf = (span: Span) => span.end ?? sim.forceParkT;
  const groups: { trip: number | null; b: number; steps: Step[]; spans: Span[] }[] = [];
  for (const step of runOrder(p.steps, sim)) {
    const span = sim.spans.get(step.id), trip = tm.get(step.id) ?? null;
    if (!span || span.disabled) continue; // never ran
    const last = groups.at(-1);
    // Steps after the last shot aren't a trip: each keeps its own name, unless it overlaps the one before.
    if (last && last.trip === trip && (trip !== null || span.start < last.b)) {
      last.steps.push(step);
      last.spans.push(span);
      last.b = Math.max(last.b, endOf(span));
    } else groups.push({ trip, b: endOf(span), steps: [step], spans: [span] });
  }
  return groups.map(({ trip, b, steps, spans }) => {
    const bad = spans.filter(s => s.cut || s.timedOut).map(endOf);
    return {
      trip, b,
      label: trip === null ? steps[0]!.name : `Trip ${trip} · ${tripLabel(steps)}`,
      a: Math.min(...spans.map(s => s.start)),
      stepIds: steps.map(s => s.id),
      ticks: spans.slice(1).map(s => s.start),
      hit: bad.length ? [Math.min(...bad), Math.max(...bad)] : null,
    };
  });
}

/** When the auto's own work is over; the rest of the 30 s is parking or standing still. */
export const endT = (sim: SimResult): number => sim.mainDoneT ?? sim.forceParkT;

/** Where playing stops: once the last ball, tip or look has finished showing on the field. */
export const stopT = (sim: SimResult): number => Math.min(sim.frames.at(-1)!.t, Math.max(endT(sim),
  ...sim.launches.map(l => l.landT + stayMs(l)),
  ...sim.events.flatMap(e => e.type === "tip" ? [e.t + TIP_MS] : e.type === "look" ? [e.t + SETTLE_MS] : [])));

/** When each of the auto's own steps began, once each; generated spans such as `<id>:stop` don't count. */
export function stepStarts(p: Project, sim: SimResult): number[] {
  const starts = new Set<number>();
  walk(p.steps, s => {
    const span = sim.spans.get(s.id);
    if (span && !span.disabled && span.start < endT(sim)) starts.add(span.start);
  });
  return [...starts].sort((a, b) => a - b);
}

/** The nearest start strictly before or after `t`; with none left, back goes to 0 and forward stays. */
export const nextStart = (starts: number[], t: number, dir: 1 | -1): number =>
  dir === 1 ? starts.find(s => s > t) ?? t : starts.filter(s => s < t).at(-1) ?? 0;

import type { Project } from "../model/types";
import { PLAN, sameCause, unforced, type Cause, type Outcome } from "../sim/outcomes";

/** The outcomes of an auto as it was when they were worked out. */
export interface Found { auto: Project; list: Outcome[] }

/** What is on show, and whether it is playing. `test`: the cause being tested, null for the plan. `tour`: Play all, and which outcome it is at. */
export interface Testing { test: Cause[] | null; tour: { list: Outcome[]; at: number } | null; playing: boolean }

export type TestAction =
  | { type: "test"; cause: Cause[] | null } // null: back to the plan. Either one ends Play all.
  | { type: "playAll"; found: Found | null }
  | { type: "played" }                      // the run on show got to its end
  | { type: "play"; on: boolean }
  | { type: "edited" }
  | { type: "lost"; test: Cause[] }         // this can't happen any more
  | { type: "opened" };                     // another auto

/** `auto` is the one being edited now. */
export function testing(s: Testing, a: TestAction, auto: Project): Testing {
  // The plan needs no test, unless a chosen side is in its way.
  const show = (cause: Cause[]) => sameCause(cause, PLAN) && unforced(auto) === auto ? null : cause;
  const visit = (list: Outcome[], at: number): Testing => ({ test: show(list[at]!.cause), tour: { list, at }, playing: true });
  switch (a.type) {
    case "test": return { test: a.cause && show(a.cause), tour: null, playing: s.playing && !s.tour };
    case "playAll": return a.found?.auto === auto ? visit(a.found.list, 0) : s;
    case "played": return s.tour && s.tour.at + 1 < s.tour.list.length ? visit(s.tour.list, s.tour.at + 1) : { ...s, tour: null, playing: false };
    case "play": return { ...s, playing: a.on };
    case "edited": return { ...s, tour: null };
    case "lost": return s.test === a.test ? { ...s, test: null, tour: null } : s;
    case "opened": return { test: null, tour: null, playing: false };
  }
}

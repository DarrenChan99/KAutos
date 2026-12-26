import { useMemo, useRef, useState } from "react";
import { plural } from "../sim/words";
import { Dot } from "./Deck";
import { frameAt } from "./fieldGeom";
import { fmtS } from "./format";
import type { Problem } from "./problems";
import type { Frame } from "../sim/simulate";
import { Popover } from "./ui";
import { useSession } from "./useSession";

type Mover = Frame["front"];
const lowered = (m: Mover) => (m.down ? m.running ? "lowered, running" : "lowered" : "raised");

/** Both intakes in few words: what runs, or else what is down. */
export function intakesText({ front, back }: Pick<Frame, "front" | "back">): string {
  const say = (word: string, is: (m: Mover) => boolean) => is(front) && is(back) ? `Intakes ${word}` : is(front) ? `Front intake ${word}` : is(back) ? `Back intake ${word}` : null;
  return say("running", m => m.running) ?? say("down", m => m.down) ?? "Intakes up";
}

/** The robot at the playhead, and how much there is to check. */
export function Status() {
  const { project, sim, t, problems } = useSession(), [open, setOpen] = useState(false), button = useRef<HTMLButtonElement>(null);
  const f = frameAt(sim, t);
  return (
    <div className="status">
      <span title={`Front intake: ${lowered(f.front)}. Back intake: ${lowered(f.back)}`}>{intakesText(f)}</span>
      <span>Flower arm {{ UP: "up", HOVER: "hovering", DOWN: "down" }[f.arm]}</span>
      <span>{f.held} of {project.robot.capacity} balls</span>
      <span className="spacer" />
      {problems.length > 0 && <span className="checks-at">
        <button ref={button} type="button" className="quiet" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}><Dot of={problems} />{problems.length} to check</button>
        {open && <Problems onClose={() => setOpen(false)} button={button} />}
      </span>}
    </div>
  );
}

/** Everything that goes wrong, by the run it happens in. Pressing one goes to where it does. */
function Problems({ button, onClose }: { button: React.RefObject<HTMLButtonElement | null>; onClose: () => void }) {
  const { problems, showProblem, lookBefore } = useSession();
  const runs = useMemo(() => {
    const out = new Map<string, Problem[]>();
    for (const q of problems) {
      const key = q.severity === "error" ? "Must be fixed" : !q.cause || q.cause.every(c => c.kind === "asPlanned") ? "As planned" : "If something goes wrong";
      out.set(key, [...out.get(key) ?? [], q]);
    }
    return [...out];
  }, [problems]);
  const go = (fn: () => void) => { onClose(); fn(); };
  return (
    <Popover onClose={onClose} anchor={button} className="problems">
      <div className="items" role="group" aria-label={plural(problems.length, "problem")}>
        {runs.map(([when, list]) => (
          <section key={when}>
            <h3>{when}</h3>
            {list.map(q => {
              const somewhere = q.stepId || q.at || q.t !== undefined, said = <><Dot of={[q]} /><span className="t"><b>{q.title}</b><span>{q.detail}</span></span>{q.t !== undefined && <span className="num">{fmtS(q.t)}</span>}</>;
              return (
                <div key={q.key} className="problem">
                  {somewhere ? <button type="button" onClick={() => go(() => showProblem(q))}>{said}</button> : <div>{said}</div>}
                  {q.stepId && q.fix === "look" && <button type="button" className="link" onClick={() => go(() => lookBefore(q.stepId!))}>Add a look</button>}
                </div>
              );
            })}
          </section>
        ))}
      </div>
    </Popover>
  );
}

import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type RefObject } from "react";
import type { StepKind } from "../model/types";
import { Icon, type IconName } from "./Icon";
import { landingTrip, stepBefore, type Spot } from "./tree";
import { Key, Popover } from "./ui";
import { useSession } from "./useSession";

const ITEMS: { kind: StepKind; key: string; label: string; icon: IconName }[] = [
  { kind: "drive", key: "D", label: "Drive along a path", icon: "route" },
  { kind: "shoot", key: "S", label: "Shoot", icon: "target" },
  { kind: "spinUp", key: "U", label: "Spin up early", icon: "rotate" },
  { kind: "intake", key: "I", label: "Intake", icon: "intake" },
  { kind: "pivot", key: "P", label: "Pivot an intake", icon: "down" },
  { kind: "flower", key: "F", label: "Flower", icon: "push" },
  { kind: "arm", key: "R", label: "Flower arm", icon: "up" },
  { kind: "wait", key: "W", label: "Wait", icon: "wait" },
  { kind: "look", key: "L", label: "Look at the HIVE", icon: "eye" },
  { kind: "pickByHive", key: "B", label: "Branch on HIVE state", icon: "branch" },
  { kind: "pickBySide", key: "Y", label: "Branch on side", icon: "branch" },
  { kind: "section", key: "G", label: "Group", icon: "file" },
];
const EDGE = 8, WIDTH = 360;

/** Opens beside the gap the step goes into, so the insert line stays in sight. With the box empty, a letter inserts its step at once. */
export function AddStepMenu({ spot, button, onChoose, onClose }: { spot: Spot; button: RefObject<HTMLElement | null>; onChoose: (kind: StepKind) => void; onClose: () => void }) {
  const { project, ghostAt } = useSession();
  const [query, setQuery] = useState("");
  const [on, setOn] = useState(0);
  const [place, setPlace] = useState<CSSProperties>({ top: 0 });
  const input = useRef<HTMLInputElement>(null), items = useRef<HTMLDivElement>(null);

  const words = query.trim().toLowerCase();
  const found = ITEMS.filter(m => m.label.toLowerCase().includes(words));
  const prev = stepBefore(project, spot), trip = useMemo(() => landingTrip(project, spot), [project, spot]);

  useLayoutEffect(() => {
    const gap = document.querySelector(".gap.on") ?? button.current!; // a closed group hides its gaps
    gap.closest(".steps") && gap.scrollIntoView({ block: "nearest" });
    const at = gap.getBoundingClientRect(), need = input.current!.closest(".pop")!.getBoundingClientRect().height;
    const above = at.top - 2 * EDGE, below = innerHeight - at.bottom - 2 * EDGE, up = below < need && above > below;
    const left = Math.max(EDGE, Math.min(at.left + 12, innerWidth - WIDTH - EDGE));
    setPlace(up ? { left, bottom: innerHeight - at.top + EDGE, maxHeight: above } : { left, top: at.bottom + EDGE, maxHeight: below });
    input.current!.focus();
  }, [button]);

  const go = (i: number) => {
    setOn(i);
    items.current?.children[i]?.scrollIntoView({ block: "nearest" });
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing || e.metaKey || e.ctrlKey || e.altKey) return;
    const letter = query === "" && ITEMS.find(m => m.key === e.key.toUpperCase());
    if (letter || e.key === "Enter") {
      e.preventDefault();
      const kind = letter ? letter.kind : found[on]?.kind;
      if (kind && !e.repeat) onChoose(kind);
    } else if ((e.key === "ArrowDown" || e.key === "ArrowUp") && found.length) {
      e.preventDefault();
      go((on + (e.key === "ArrowDown" ? 1 : found.length - 1)) % found.length);
    } else if (e.key === "Tab" || (e.repeat && query === "")) e.preventDefault(); // the A that opened it may still be held
  };

  return (
    <Popover onClose={onClose} anchor={button} className="add" style={{ position: "fixed", width: WIDTH, ...place }}
      onMouseDown={e => { if (e.target !== input.current) e.preventDefault(); /* the keys work only while the input has focus */ }}>
      <div className="ctx">
        <span className="where">{prev ? <>Insert after <b>{prev.name}</b></> : <>Insert as the <b>first step</b></>}</span>
        <span>{[trip && `Trip ${trip}`, ghostAt !== null && `${(ghostAt / 1000).toFixed(1)} s`].filter(Boolean).join(" · ")}</span>
      </div>
      <div className="search">
        <Icon name="search" />
        <input ref={input} className="q" value={query} onChange={e => { setQuery(e.target.value); setOn(0); }} onKeyDown={onKeyDown} spellCheck={false} autoComplete="off"
          role="combobox" aria-label="Find a step to add" aria-expanded aria-controls="add-items" aria-autocomplete="list" aria-activedescendant={found[on] && `add-${found[on].kind}`} />
        {query === "" && <span className="hint">Press a letter, or up/down</span>}
      </div>
      <div ref={items} className="items" id="add-items" role="listbox" aria-label="Steps">
        {found.map((m, i) => (
          <div key={m.kind} id={`add-${m.kind}`} role="option" aria-selected={i === on} className={i === on ? "mi on" : "mi"}
            onPointerMove={() => setOn(i)} onClick={() => onChoose(m.kind)}>
            <Icon name={m.icon} /><span className="lbl">{m.label}</span>{query === "" && <Key>{m.key}</Key>}
          </div>
        ))}
        {found.length === 0 && <div className="empty-note">No step matches "{query}"</div>}
      </div>
      <div className="foot"><Key>↑</Key><Key>↓</Key><span>move</span><Key>↵</Key><span>insert</span><Key>esc</Key><span>close</span></div>
    </Popover>
  );
}

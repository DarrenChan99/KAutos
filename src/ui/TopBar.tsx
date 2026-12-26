import { useEffect, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { AgentMenu } from "./AgentMenu";
import { Icon, type IconName } from "./Icon";
import { Library } from "./Library";
import { combo } from "./platform";
import { Button, Key, Popover } from "./ui";
import { useSession } from "./useSession";

/** The Path K mark stands in for the K: same cap height, baseline and stem weight as the outlined "Autos". 12 px puts both edges on whole pixels. */
const Logo = () => (
  <svg className="logo" role="img" aria-label="KAutos" height="12" viewBox="-11.6 4 477.5 100">
    <path fill="none" style={{ stroke: "var(--brand)" }} strokeWidth="2.83" transform="translate(-23.9 -1.88) scale(5.882)" d="M3.5 1V18M16.5 1A8.5 8.5 0 0 1 15.99 3.91M15.05 5.75A8.5 8.5 0 0 1 8 9.5H3.5M8 9.5A8.5 8.5 0 0 1 16.5 18" />
    <path fill="currentColor" d="M91.7 104 131.7 4H149.3L189.2 104H171.6L161.8 79.4H119.1L109.3 104ZM124.6 64.7H156.3L140.5 24.8ZM223.3 105.7Q214.9 105.7 208.8 102.3Q202.7 98.9 199.5 91.6Q196.2 84.3 196.2 72.9V32.6H212.1V69.1Q212.1 77.6 214.1 82.3Q216.1 87 219.7 88.8Q223.2 90.7 227.7 90.8Q235.8 90.8 240.2 85.4Q244.7 80 244.7 69.8V32.6H260.6V104H245.6L244.9 93.9Q241.4 99.6 235.9 102.6Q230.4 105.7 223.3 105.7ZM305.2 105.7Q293.9 105.7 288 100Q282 94.4 282 83.9V46.3H270.2V32.6H282V10.3H298V32.6H317.2V46.3H298V80.9Q298 85.8 300.3 88.4Q302.7 91 307.2 91Q308.7 91 310.3 90.4Q312 89.8 314.2 88.3L320 100.5Q316.4 103 312.7 104.4Q308.9 105.7 305.2 105.7ZM363.4 105.7Q352.6 105.7 344.3 100.9Q336 96.1 331.3 87.7Q326.6 79.3 326.6 68.3Q326.6 57.3 331.2 48.9Q335.9 40.4 344.2 35.6Q352.5 30.9 363.1 30.9Q373.9 30.9 382.2 35.6Q390.5 40.4 395.1 48.9Q399.8 57.3 399.8 68.3Q399.8 79.3 395.1 87.7Q390.5 96.1 382.3 100.9Q374 105.7 363.4 105.7ZM363.4 91Q369.3 91 373.9 88.1Q378.4 85.2 380.9 80.1Q383.5 75 383.5 68.3Q383.5 61.6 380.9 56.5Q378.4 51.4 373.7 48.4Q369.1 45.5 363.1 45.5Q357.2 45.5 352.6 48.4Q348 51.4 345.4 56.5Q342.9 61.6 342.9 68.3Q342.9 75 345.5 80.1Q348.1 85.2 352.8 88.1Q357.4 91 363.4 91ZM438.1 105.7Q430.9 105.7 424.9 103.5Q419 101.4 414.7 97.5Q410.4 93.6 408.1 88.3L421.9 82.1Q424.1 86.1 428.3 88.8Q432.4 91.5 437.7 91.5Q443.2 91.5 446.5 89.6Q449.9 87.8 449.9 84.3Q449.9 81 447.3 79.2Q444.7 77.4 440 76.2L433.3 74.5Q423.2 71.8 417.5 66.2Q411.8 60.5 411.8 53.3Q411.8 42.6 418.7 36.7Q425.6 30.9 438.6 30.9Q445.2 30.9 450.7 32.8Q456.3 34.7 460.2 38.2Q464.2 41.7 465.8 46.4L452.5 52.4Q451.1 48.8 447.1 46.9Q443.1 45 438.3 45Q433.4 45 430.7 47Q427.9 49.1 427.9 52.8Q427.9 55.1 430.4 56.8Q432.8 58.5 437.4 59.7L445.8 61.8Q452.8 63.5 457.2 67.1Q461.7 70.7 463.8 75.2Q465.9 79.7 465.9 84.3Q465.9 90.8 462.3 95.6Q458.6 100.4 452.4 103.1Q446.1 105.7 438.1 105.7Z" />
  </svg>
);

export function TopBar() {
  const { project, sel, editor, select, closeEditor, save, library, setLibrary, setExporting, placing, undo, redo, canUndo, canRedo } = useSession(), empty = project.steps.length === 0;
  const [menu, setMenu] = useState<"more" | "agents" | null>(null), more = useRef<HTMLButtonElement>(null);
  const title = useRef<HTMLButtonElement>(null), close = () => setLibrary(false);
  const red = project.alliance === "RED", start = editor && sel.kind === "start";
  const error = typeof save === "object" ? `Not saved: ${save.error}` : null;
  return (
    <header className="top">
      <Logo />
      <span className="lib-at">
        <button ref={title} type="button" className={library ? "title-btn open" : "title-btn"} aria-haspopup="listbox" aria-expanded={library} title={project.name}
          onClick={e => { e.currentTarget.focus(); /* Safari doesn't */ setLibrary(!library); }}><span className="nm">{project.name}</span><Icon name="chev" size={14} /></button>
        {library && <Library button={title} onClose={close} />}
      </span>
      {!placing && <button type="button" className={start ? "side-btn on" : "side-btn"} aria-pressed={start} title="Alliance, start pose and park" onClick={() => start ? closeEditor() : select({ kind: "start" })}>
        <span className="dot" style={{ background: red ? "var(--tape-red)" : "var(--tape-blue)" }} />{red ? "Red" : "Blue"}</button>}
      <span className="spacer" />
      <span className={error ? "save error" : save === "saving" ? "save" : "save done"} role="status" title={error ?? undefined}>{error ?? (save === "saving" ? "Saving" : "Saved")}</span>
      <Button className="ghost icon" aria-label="Undo" title={`Undo (${combo("Z")})`} disabled={!canUndo} onClick={undo}><Icon name="undo" size={20} /></Button>
      <Button className="ghost icon" aria-label="Redo" title={`Redo (${combo("Z", true)})`} disabled={!canRedo} onClick={redo}><Icon name="redo" size={20} /></Button>
      <span className="more-at">
        <Button ref={more} className={menu ? "ghost icon on" : "ghost icon"} aria-label="More" title="More" aria-haspopup="menu" aria-expanded={menu !== null} onClick={e => { e.currentTarget.focus(); /* Safari doesn't */ setMenu(menu ? null : "more"); }}><Icon name="more" size={20} /></Button>
        {menu === "more" && <MoreMenu button={more} onClose={() => setMenu(null)} onAgents={() => setMenu("agents")} />}
        {menu === "agents" && <AgentMenu button={more} onClose={() => setMenu(null)} />}
      </span>
      <Button className="primary export" disabled={empty} title={placing ? "Place the robot first" : empty ? "Add a step first" : `Export Java (${combo("E")})`} onClick={() => setExporting(true)}>Export Java</Button>
    </header>
  );
}

/** What isn't needed all the time. */
function MoreMenu({ button, onClose, onAgents }: { button: RefObject<HTMLButtonElement | null>; onClose: () => void; onAgents: () => void }) {
  const { settings, setSettings, tab, setTab, outcomes, placing, setImporting } = useSession(), [on, setOn] = useState(0), list = useRef<HTMLDivElement>(null);
  useEffect(() => { list.current!.focus(); }, []);
  const items: { label: string; icon: IconName; meta?: number; off?: boolean; run: () => void }[] = [
    { label: "Outcomes", icon: "branch", meta: outcomes?.list.length, off: placing, run: () => { onClose(); setTab(tab === "outcomes" ? "steps" : "outcomes"); } },
    { label: "Settings", icon: "gear", run: () => { onClose(); setSettings(!settings); } },
    { label: "Import", icon: "import", run: () => { onClose(); setImporting(true); } },
    { label: "Agent prompts", icon: "terminal", run: onAgents },
  ];
  const pick = (i: number) => { if (items[i]!.off) return; button.current?.focus(); items[i]!.run(); };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Tab") return onClose();
    if (e.key === "ArrowDown" || e.key === "ArrowUp") setOn((on + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length);
    else if (e.key === "Enter" || e.key === " ") { if (!e.repeat) pick(on); }
    else return;
    e.preventDefault();
  };
  return (
    <Popover onClose={onClose} anchor={button} className="more-menu">
      <div ref={list} className="items" role="menu" tabIndex={-1} aria-label="More" aria-activedescendant={`more-${on}`} onKeyDown={onKeyDown}>
        {items.map((m, i) => (
          <div key={m.label} id={`more-${i}`} role="menuitem" aria-disabled={m.off} className={`mi${i === on ? " on" : ""}${m.off ? " off" : ""}`} onPointerMove={() => setOn(i)} onClick={() => pick(i)}>
            <Icon name={m.icon} size={18} /><span className="lbl">{m.label}</span><span className="num">{m.meta}</span>
          </div>
        ))}
      </div>
      <div className="foot"><span><Key>Space</Key>play</span><span><Key>←</Key><Key>→</Key>move</span><span><Key>A</Key>add</span></div>
    </Popover>
  );
}

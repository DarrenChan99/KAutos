import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent, type RefObject } from "react";
import { listAutos, nameProblem, unreadables, type Listed, type Unreadable } from "../store/library";
import { plural } from "../sim/words";
import { ago } from "./ago";
import { Icon, type IconName } from "./Icon";
import { safariNote } from "./platform";
import { copyName, openAuto } from "./session";
import { Button, download, Key, Popover } from "./ui";
import { store, useSession } from "./useSession";

/** What the arrows go through, by `key`: the autos, then what can't be read, then New auto and Import. */
type Option = { key: string; name: string; auto?: Listed; bad?: Unreadable };
const NEW = "new", IMPORT = "import";

/** The autos stored in this browser. Focus stays in the search box, but for a rename and a row's menu. */
export function Library({ button, onClose }: { button: RefObject<HTMLButtonElement | null>; onClose: () => void }) {
  const { auto, openId, newAuto, setImporting, saveFile, duplicate, remove, rename, showToast, libraryVersion } = useSession();
  const [query, setQuery] = useState("");
  const [menu, setMenu] = useState<string | null>(null);     // the auto whose menu is open
  const [renaming, setRenaming] = useState<string | null>(null);
  const [now] = useState(Date.now);
  const input = useRef<HTMLInputElement>(null), more = useRef<HTMLButtonElement>(null);

  const all = useMemo<Option[]>(() => [
    ...listAutos(store).map(a => ({ key: a.id, name: a.name, auto: a })),
    ...unreadables(store).map((bad, i) => ({ key: `unread${i}`, name: bad.name ?? "Unreadable autos", bad })),
  ], [libraryVersion]).map(o => o.key === auto.id ? { ...o, name: auto.name } : o); // renamed, but not stored yet
  const [picked, setOn] = useState<string | null>(() => (all.find(o => o.key === auto.id) ?? all[0])?.key ?? NEW); // a new auto isn't stored yet
  const matches = (text: string) => all.filter(o => o.name.toLowerCase().includes(text.trim().toLowerCase()));
  const found = matches(query), rows = found.filter(o => o.auto), bad = found.filter(o => o.bad), count = all.filter(o => o.auto).length;
  const on = picked === NEW || picked === IMPORT || found.some(o => o.key === picked) ? picked : null; // another tab may have deleted it

  const show = (key: string | null) => { setOn(key); if (key) document.getElementById(`lib-${key}`)?.scrollIntoView({ block: "nearest" }); };
  useLayoutEffect(() => { input.current!.focus(); show(on); }, []);
  const back = () => { setMenu(null); setRenaming(null); input.current!.focus(); };
  const leave = () => { onClose(); button.current?.focus(); };

  const choose = (key: string | null) => {
    const o = found.find(q => q.key === key);
    if (o?.bad) return download(copyName(o.bad), o.bad.text);
    if (!o && key !== NEW && key !== IMPORT) return;
    leave();
    if (o) openId(o.key); else if (key === NEW) newAuto(); else setImporting(true);
  };
  const act = { // what a row's menu does
    rename: (id: string) => { setMenu(null); setRenaming(id); },
    duplicate: (id: string) => { leave(); duplicate(id); },
    file: (id: string) => {
      back();
      const p = id === auto.id ? auto : openAuto(store, id).project; // with the edits that aren't stored yet
      if (p.id !== id) return showToast({ text: "That auto can't be opened, so there is no file of it" });
      saveFile(p);
    },
    remove: (id: string) => {
      const i = rows.findIndex(o => o.key === id);
      back(); show((rows[i + 1] ?? rows[i - 1])?.key ?? null);
      if (rows.length === 1) setQuery(""); // nothing is left to look at
      remove(id);
    },
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing || e.metaKey || e.ctrlKey || e.altKey) return;
    const keys = [...found.map(o => o.key), NEW, IMPORT], at = on === null ? -1 : keys.indexOf(on), { selectionStart, value } = e.currentTarget;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") show(keys[e.key === "ArrowDown" ? (at + 1) % keys.length : at <= 0 ? keys.length - 1 : at - 1]!);
    else if (e.key === "Enter") { if (!e.repeat) choose(on); }
    else if (e.key === "ArrowRight" && selectionStart === value.length && rows.some(o => o.key === on)) setMenu(on);
    else if (e.key === "Escape") leave();
    else if (e.key !== "Tab") return;
    e.preventDefault();
    e.stopPropagation();
  };
  const option = (key: string, off?: boolean) => ({ id: `lib-${key}`, role: "option", "aria-selected": key === on, "aria-disabled": off, onPointerMove: () => { if (!menu) setOn(key); } });

  return (
    <Popover onClose={onClose} anchor={button} className="lib"
      onMouseDown={(e: MouseEvent) => { if (!(e.target instanceof HTMLInputElement)) e.preventDefault(); /* the keys work only while an input or the menu has focus */ }}>
      <div className="search">
        <Icon name="search" />
        <input ref={input} className="q" value={query} placeholder="Search autos" onKeyDown={onKeyDown} spellCheck={false} autoComplete="off"
          onChange={e => { setQuery(e.target.value); show(matches(e.target.value)[0]?.key ?? null); }}
          role="combobox" aria-label="Search autos" aria-expanded aria-controls="lib-items" aria-autocomplete="list" aria-activedescendant={on === null ? undefined : `lib-${on}`} />
      </div>
      <div className="list" id="lib-items" role="listbox" aria-label="Autos">
        <div className="items">
          <div className="group-h">{plural(count, "auto")} on this computer</div>
          {rows.map(({ key, name, auto: a }) => key === renaming
            ? <Rename key={key} of={a!} name={name} problem={to => nameProblem(store, key, to)} onRename={to => rename(key, to)} onLeft={why => { setRenaming(was => was === key ? null : was); if (why) showToast({ text: `Couldn't rename "${name}": ${why}` }); }} onDone={back} />
            : (
              <div key={key} {...option(key)} className={`ar${key === auto.id ? " cur" : ""}${key === on ? " on" : ""}`} onClick={() => choose(key)}>
                <span className="ck">{key === auto.id && <Icon name="check" />}</span>
                <Side of={a!} />
                <span className="nm" title={name}>{name}</span>
                {key === on
                  ? <button ref={more} type="button" tabIndex={-1} className="mo" aria-label={`More for ${name}`} aria-haspopup="menu" aria-expanded={key === menu} title="More (→)" onClick={e => { e.stopPropagation(); if (menu) back(); else setMenu(key); }}><Icon name="more" /></button>
                  : <span className="when">{ago(a!.updatedAt, now)}</span>}
                <button type="button" tabIndex={-1} className="mo del" aria-label={`Delete ${name}`} title="Delete" onClick={e => { e.stopPropagation(); act.remove(key); }}><Icon name="trash" /></button>
              </div>
            ))}
          {found.length === 0 && <div className="empty-note">No auto matches "{query}"</div>}
          {bad.length > 0 && <div className="group-h">Can't be opened, but still stored</div>}
          {bad.map(({ key, name }) => (
            <div key={key} {...option(key, true)} className={key === on ? "ar bad on" : "ar bad"}>
              <span className="ck"><Icon name="alert" /></span>
              <span className="nm" title={name}>{name}</span>
              <Button tabIndex={-1} onClick={() => choose(key)}>Download a copy</Button>
            </div>
          ))}
        </div>
        {safari && <p className="safari">{safari}</p>}
        <div className="foot">
          <div {...option(NEW)} className={on === NEW ? "mi on" : "mi"} onClick={() => choose(NEW)}><Icon name="plus" /><span className="lbl">New auto</span></div>
          <div {...option(IMPORT)} className={on === IMPORT ? "mi on" : "mi"} onClick={() => choose(IMPORT)}><Icon name="import" /><span className="lbl">Import</span></div>
        </div>
      </div>
      {menu && <RowMenu anchor={more} onClose={back} onPick={what => act[what](menu)} />}
    </Popover>
  );
}

const Side = ({ of }: { of: Listed }) => <span className="dot" style={{ background: of.alliance === "RED" ? "var(--tape-red)" : "var(--tape-blue)" }} />;

/** Enter keeps the name, Esc drops it. Leaving it any other way keeps a name that can be used. */
function Rename({ of, name, problem, onRename, onDone, onLeft }: { of: Listed; name: string; problem: (to: string) => string | null; onRename: (to: string) => string | null; onDone: () => void; onLeft: (why: string | null) => void }) {
  const [to, setTo] = useState(name), [refused, setRefused] = useState<string | null>(null);
  const why = to === name ? null : problem(to) ?? refused, input = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => { input.current!.select(); }, []);
  const over = useRef(false), left = useRef(() => {});
  const keep = () => { const no = to === name ? null : onRename(to); over.current = !no; setRefused(no); if (!no) onDone(); };
  useLayoutEffect(() => { left.current = () => { if (!over.current) { over.current = true; onLeft(to === name || why ? null : onRename(to)); } }; });
  useLayoutEffect(() => () => left.current(), []); // a press outside takes the whole list away, without a blur
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing || (e.key !== "Enter" && e.key !== "Escape" && e.key !== "Tab")) return;
    e.preventDefault();
    e.stopPropagation(); // Esc leaves the name, not the list
    if (e.key === "Escape") { over.current = true; onDone(); } else if (e.key === "Enter" && !why) keep();
  };
  return (
    <div className="ren">
      <Side of={of} />
      <span className={why ? "input bad" : "input"}><input ref={input} aria-label={`New name for ${name}`} aria-invalid={!!why} value={to} onChange={e => { setTo(e.target.value); setRefused(null); }} onKeyDown={onKeyDown} onBlur={() => left.current()} spellCheck={false} autoComplete="off" /></span>
      {why && <span className="why" role="alert">{why}</span>}
    </div>
  );
}

const MENU: { what: "rename" | "duplicate" | "file" | "remove"; label: string; icon: IconName; key: string; keys: string[] }[] = [
  { what: "rename", label: "Rename", icon: "rename", key: "R", keys: ["r"] },
  { what: "duplicate", label: "Duplicate", icon: "dup", key: "D", keys: ["d"] },
  { what: "file", label: "Save as file", icon: "save", key: "S", keys: ["s"] },
  { what: "remove", label: "Delete", icon: "trash", key: "⌫", keys: ["Backspace", "Delete"] },
];
const EDGE = 8, safari = safariNote(navigator.userAgent, navigator.maxTouchPoints);

/** Beside its row. The sheet under it takes a press elsewhere, so that only closes the menu. */
function RowMenu({ anchor, onClose, onPick }: { anchor: RefObject<HTMLElement | null>; onClose: () => void; onPick: (what: (typeof MENU)[number]["what"]) => void }) {
  const [on, setOn] = useState(0), [place, setPlace] = useState<CSSProperties>({});
  const list = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const at = anchor.current!.getBoundingClientRect(), { width, height } = list.current!.parentElement!.getBoundingClientRect();
    setPlace({ left: Math.min(at.right + EDGE, innerWidth - width - EDGE), top: Math.max(EDGE, Math.min(at.top, innerHeight - height - EDGE)) });
  }, [anchor]);
  useEffect(() => { list.current!.focus(); }, []);
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    e.preventDefault();
    e.stopPropagation(); // Esc leaves the menu, not the list
    const hit = MENU.find(m => m.keys.includes(e.key.length === 1 ? e.key.toLowerCase() : e.key));
    if (e.key === "Escape" || e.key === "ArrowLeft") onClose();
    else if (e.key === "ArrowDown" || e.key === "ArrowUp") setOn((on + (e.key === "ArrowDown" ? 1 : MENU.length - 1)) % MENU.length);
    else if (!e.repeat && (hit || e.key === "Enter" || e.key === " ")) onPick((hit ?? MENU[on]!).what);
  };
  return (
    <>
      <div className="under" onClick={onClose} />
      <Popover onClose={() => {}} className="rowmenu" style={place}>
        <div ref={list} className="items" role="menu" tabIndex={-1} aria-label="Auto" aria-activedescendant={`lib-do-${MENU[on]!.what}`} onKeyDown={onKeyDown}>
          {MENU.map((m, i) => <Fragment key={m.what}>
            {m.what === "remove" && <hr />}
            <div id={`lib-do-${m.what}`} role="menuitem" className={`mi${m.what === "remove" ? " danger" : ""}${i === on ? " on" : ""}`} onPointerMove={() => setOn(i)} onClick={() => onPick(m.what)}>
              <Icon name={m.icon} /><span className="lbl">{m.label}</span><Key>{m.key}</Key>
            </div>
          </Fragment>)}
        </div>
      </Popover>
    </>
  );
}

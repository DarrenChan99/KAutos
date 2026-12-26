import { useEffect, useLayoutEffect, useRef, useState, type ComponentProps, type CSSProperties, type MouseEventHandler, type ReactNode, type RefObject } from "react";
import { Icon } from "./Icon";
import { useLeave } from "./motion";

export function Button({ className = "", ...rest }: ComponentProps<"button">) {
  return <button type="button" className={`btn ${className}`} {...rest} />;
}

/** `off` disables an option and says why. */
export function Seg<T extends string | number>({ options, value, onChange, label }: { options: { value: T; label: ReactNode; off?: string | null }[]; value: T | undefined; onChange: (v: T) => void; label?: string }) {
  // The thumb slides to the chosen option. It is placed at once the first time, and when the options change size.
  const root = useRef<HTMLDivElement>(null), thumb = useRef<HTMLSpanElement>(null);
  const put = useRef(() => {});
  useLayoutEffect(() => {
    put.current = () => {
      const on = root.current!.querySelector<HTMLElement>(":scope > .on"), at = thumb.current!.style;
      at.opacity = on ? "1" : "0";
      if (on) { at.width = `${on.offsetWidth}px`; at.transform = `translateX(${on.offsetLeft}px)`; }
    };
    put.current();
  });
  useLayoutEffect(() => {
    const seen = new ResizeObserver(() => { const el = thumb.current; if (!el) return; el.style.transition = "none"; put.current(); void el.offsetWidth; el.style.transition = ""; });
    seen.observe(root.current!);
    return () => seen.disconnect();
  }, []);
  return (
    <div ref={root} className="seg" role="group" aria-label={label}>
      <span ref={thumb} className="thumb" aria-hidden="true" />
      {options.map(o => (
        <button key={o.value} type="button" className={o.value === value ? "on" : ""} aria-pressed={o.value === value} disabled={!!o.off} title={o.off ?? undefined} onClick={() => onChange(o.value)}>{o.label}</button>
      ))}
    </div>
  );
}

/** A small whole number, one step at a time. */
export function Stepper({ label, value, max, of, onChange }: { label: string; value: number; max: number; of: ReactNode; onChange: (n: number) => void }) {
  return (
    <span className="stepper" role="group" aria-label={label}>
      <button type="button" aria-label="Fewer" disabled={value <= 0} onClick={() => onChange(value - 1)}><Icon name="minus" size={14} /></button>
      <span aria-live="polite">{value} {of}</span>
      <button type="button" aria-label="More" disabled={value >= max} onClick={() => onChange(value + 1)}><Icon name="plus" size={14} /></button>
    </span>
  );
}

/** Saves a text as a file. No type is given, so no browser adds an ending of its own to the name. */
export function download(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text])), a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url));
}

export const Key = ({ children }: { children: ReactNode }) => <kbd className="key">{children}</kbd>;

export function Disclosure({ label, children }: { label: string; children: ReactNode }) {
  return <details className="disc"><summary><Icon name="right" />{label}</summary>{children}</details>;
}

/**
 * Mount it to open it. Closes on Esc and on a press outside; pass the trigger as `anchor` so pressing it can toggle.
 * `data-overlay` tells the global key handler that this owns the keys.
 */
export function Popover({ onClose, anchor, className = "", style, onMouseDown, children }: { onClose: () => void; anchor?: RefObject<HTMLElement | null>; className?: string; style?: CSSProperties; onMouseDown?: MouseEventHandler; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [opener] = useState(() => document.activeElement); // read before a child takes focus
  useLeave(ref);
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      const at = e.target as Node;
      if (!ref.current?.contains(at) && !anchor?.current?.contains(at)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      onClose();
      if (opener instanceof HTMLElement) opener.focus();
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("pointerdown", onDown); document.removeEventListener("keydown", onKey); };
  }, [onClose, anchor, opener]);
  return <div ref={ref} className={`pop ${className}`} style={style} onMouseDown={onMouseDown} data-overlay>{children}</div>;
}

/** Closes a panel on Esc, unless a field, menu or sheet on top takes it, and gives the focus back. */
export function useEsc(onClose: () => void): void {
  const [opener] = useState(() => document.activeElement), close = useRef(onClose);
  useEffect(() => { close.current = onClose; });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || document.querySelector("[data-overlay]")) return;
      close.current();
      if (opener instanceof HTMLElement) opener.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [opener]);
}

/** `act`: something to do next. `stays`: an edit or another auto doesn't clear it, and with an Undo it leaves by itself only if it is `brief`. */
export interface ToastMsg { text: string; onUndo?: () => void; act?: { label: string; run: () => void }; brief?: boolean; stays?: boolean }

/** An Undo or `brief` toast leaves after 6 s; an error stays until it is dismissed. */
export function Toast({ msg, onClose }: { msg: ToastMsg | null; onClose: () => void }) {
  const close = useRef(onClose);
  useEffect(() => { close.current = onClose; });
  useEffect(() => {
    if (!msg?.brief && (!msg?.onUndo || msg.stays)) return;
    const id = setTimeout(() => close.current(), 6000);
    return () => clearTimeout(id);
  }, [msg]);
  return (
    <div role="status">
      {msg && <Said msg={msg} onClose={onClose} />}
    </div>
  );
}

function Said({ msg, onClose }: { msg: ToastMsg; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useLeave(ref);
  return (
    <div ref={ref} className="toast">
      <span className="t">{msg.text}</span>
      {msg.onUndo && <Button onClick={() => { onClose(); msg.onUndo!(); /* it may have more to say */ }}>Undo</Button>}
      {msg.act && <Button onClick={() => { onClose(); msg.act!.run(); }}>{msg.act.label}</Button>}
      <Button className="ghost icon" aria-label="Dismiss" onClick={onClose}><Icon name="x" /></Button>
    </div>
  );
}

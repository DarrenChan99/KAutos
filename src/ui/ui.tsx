import { useEffect, useRef, useState, type ComponentProps, type CSSProperties, type MouseEventHandler, type ReactNode, type RefObject } from "react";
import { Icon } from "./Icon";

export function Button({ className = "", ...rest }: ComponentProps<"button">) {
  return <button type="button" className={`btn ${className}`} {...rest} />;
}

/** `off` disables an option and says why. */
export function Seg<T extends string | number>({ options, value, onChange, label }: { options: { value: T; label: ReactNode; off?: string | null }[]; value: T | undefined; onChange: (v: T) => void; label?: string }) {
  return (
    <div className="seg full" role="group" aria-label={label}>
      {options.map(o => (
        <button key={o.value} type="button" className={o.value === value ? "on" : ""} aria-pressed={o.value === value} disabled={!!o.off} title={o.off ?? undefined} onClick={() => onChange(o.value)}>{o.label}</button>
      ))}
    </div>
  );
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

export interface ToastMsg { text: string; onUndo?: () => void }

/** An Undo toast leaves after 6 s; an error stays until it is dismissed. */
export function Toast({ msg, onClose }: { msg: ToastMsg | null; onClose: () => void }) {
  const close = useRef(onClose);
  useEffect(() => { close.current = onClose; });
  useEffect(() => {
    if (!msg?.onUndo) return;
    const id = setTimeout(() => close.current(), 6000);
    return () => clearTimeout(id);
  }, [msg]);
  return (
    <div role="status">
      {msg && (
        <div className="toast">
          <span className="t">{msg.text}</span>
          {msg.onUndo && <Button onClick={() => { msg.onUndo!(); onClose(); }}>Undo</Button>}
          <Button className="ghost icon" aria-label="Dismiss" onClick={onClose}><Icon name="x" /></Button>
        </div>
      )}
    </div>
  );
}

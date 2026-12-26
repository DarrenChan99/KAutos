import { useRef, useState, type KeyboardEvent } from "react";
import { fmtNum, parseNum, type Range } from "./format";
import { Icon } from "./Icon";

/** Text being typed. Leaving the field or Enter hands it over, Esc drops it; either way the field then shows its value again. */
function useDraft(take: (text: string) => void) {
  const [draft, setDraft] = useState<string | null>(null);
  const dropped = useRef(false);
  return {
    draft,
    input: {
      onFocus: (e: { target: HTMLInputElement }) => e.target.select(),
      onChange: (e: { target: HTMLInputElement }) => setDraft(e.target.value),
      onBlur: () => {
        if (draft !== null && !dropped.current) take(draft);
        dropped.current = false;
        setDraft(null);
      },
      onKeyDown: (e: KeyboardEvent<HTMLInputElement>) => {
        if (e.nativeEvent.isComposing || (e.key !== "Enter" && e.key !== "Escape")) return;
        e.preventDefault(); // Esc must not also close what the field is in
        dropped.current = e.key === "Escape";
        e.currentTarget.blur();
      },
      spellCheck: false, autoComplete: "off",
    },
  };
}

/** A number that is always valid: text that isn't one, or is out of range, goes back to the last value. With `onClear` it can also be unset, and shows `placeholder`. */
export function NumField({ label, value, unit, range = {}, fmt = fmtNum, placeholder, disabled, tag, onCommit, onClear }: {
  label: string; tag?: string; value: number | undefined; unit?: string; range?: Range; fmt?: (n: number) => string; placeholder?: number; disabled?: boolean; onCommit: (n: number) => void; onClear?: () => void;
}) {
  const shown = value === undefined ? "" : fmt(value);
  const { draft, input } = useDraft(text => {
    const n = parseNum(text, range);
    if (n !== null && n !== value && n !== parseNum(shown)) onCommit(n); // 2100.0 is still 2100
  });
  const { min, max } = range;
  return (
    <span className={draft && parseNum(draft, range) === null ? "input numeric bad" : "input numeric"} title={min !== undefined && max !== undefined ? `${fmtNum(min)} to ${fmtNum(max)}` : undefined}>
      {tag && <span className="tag">{tag}</span>}
      <input className="num" size={Math.max(3, (draft ?? (shown || String(placeholder ?? ""))).length)} inputMode="decimal" aria-label={label} value={draft ?? shown} placeholder={placeholder === undefined ? undefined : fmt(placeholder)} disabled={disabled} {...input} />
      {onClear && value !== undefined && <button type="button" className="clear" aria-label={`${label}: back to the default`} title="Back to the default" onClick={onClear}><Icon name="x" size={12} /></button>}
      {unit && <span className="u">{unit}</span>}
    </span>
  );
}

/** Text checked while it is typed; a refused text says why and is not kept. `error` is a reason from elsewhere, such as saving. */
export function TextField({ label, value, placeholder, focus, check, error, onCommit }: {
  label: string; value: string; placeholder?: string; focus?: boolean; check?: (text: string) => string | null; error?: string | null; onCommit: (text: string) => void;
}) {
  const { draft, input } = useDraft(text => { if (text !== value && !check?.(text)) onCommit(text); });
  const why = (draft !== null && draft !== value && check?.(draft)) || error;
  return (
    <label className="fld">
      <span className="l">{label}</span>
      <span className={why ? "input bad" : "input"}><input value={draft ?? value} placeholder={placeholder} autoFocus={focus} aria-invalid={!!why} {...input} /></span>
      {why && <span className="why" role="alert">{why}</span>}
    </label>
  );
}

/** A name as a title that can be typed over. */
export function TitleField({ label, value, check, error, onCommit }: { label: string; value: string; check: (text: string) => string | null; error?: string | null; onCommit: (text: string) => void }) {
  const { draft, input } = useDraft(text => { if (text !== value && !check(text)) onCommit(text); });
  const why = (draft !== null && draft !== value && check(draft)) || error;
  return (
    <span className="titled">
      <label title="Rename"><input className="title" size={Math.max(4, (draft ?? value).length)} aria-label={label} value={draft ?? value} aria-invalid={!!why} {...input} /><Icon name="rename" /></label>
      {why && <span className="why" role="alert">{why}</span>}
    </span>
  );
}

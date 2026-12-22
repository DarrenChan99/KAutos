import { Icon } from "./Icon";
import { Button } from "./ui";

interface Props {
  severity: "error" | "warning"; title: string; detail: string;
  index: number; count: number; onPrev: () => void; onNext: () => void;
  actions: { label: string; onClick(): void }[];
  onClose?: () => void;
}

/** One line over the field, or two where it is narrow. `index` counts from 0. */
export function Banner({ severity, title, detail, index, count, onPrev, onNext, actions, onClose }: Props) {
  const [, name, rest] = /^("[^"]*")(.*)$/.exec(title) ?? [null, "", title]; // a long step name must not push out what is wrong with it
  return (
    <div className={severity === "error" ? "banner error" : "banner"}>
      <Icon name="alert" />
      <div className="t" role="status" title={`${title}. ${detail}`}><b>{name && <span className="name">{name}</span>}<span>{rest}</span></b><span className="sec">{detail}</span></div>
      {count > 1 && (
        <div className="pager" role="group" aria-label="Problems">
          <Button className="ghost icon prev" aria-label="Previous problem" title="Previous problem" onClick={onPrev}><Icon name="right" /></Button>
          <span className="num">{index + 1} of {count}</span>
          <Button className="ghost icon" aria-label="Next problem" title="Next problem" onClick={onNext}><Icon name="right" /></Button>
        </div>
      )}
      {actions.map(a => <Button key={a.label} onClick={a.onClick}>{a.label}</Button>)}
      {onClose && <Button className="ghost icon" aria-label="Dismiss" title="Dismiss" onClick={onClose}><Icon name="x" /></Button>}
    </div>
  );
}

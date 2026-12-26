import { Icon } from "./Icon";
import { Button } from "./ui";

interface Props { title: string; detail: string; actions: { label: string; onClick(): void }[]; onClose?: () => void }

/** What must be seen, over the field. */
export function Banner({ title, detail, actions, onClose }: Props) {
  return (
    <div className="banner">
      <Icon name="alert" size={18} />
      <div className="t" role="status" title={`${title}. ${detail}`}><b>{title}</b><span className="sec">{detail}</span></div>
      {actions.map(a => <Button key={a.label} onClick={a.onClick}>{a.label}</Button>)}
      {onClose && <Button className="ghost icon" aria-label="Dismiss" title="Dismiss" onClick={onClose}><Icon name="x" /></Button>}
    </div>
  );
}

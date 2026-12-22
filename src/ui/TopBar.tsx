import { Icon, type IconName } from "./Icon";
import type { ThemePref } from "./session";
import { Button } from "./ui";
import { useSession } from "./useSession";

const THEMES: Record<ThemePref, { label: string; icon: IconName; next: ThemePref }> = {
  system: { label: "System", icon: "monitor", next: "light" },
  light: { label: "Light", icon: "sun", next: "dark" },
  dark: { label: "Dark", icon: "moon", next: "system" },
};

export function TopBar() {
  const { project, save, theme, setTheme } = useSession();
  const { label, icon, next } = THEMES[theme];
  const red = project.alliance === "RED";
  const error = typeof save === "object" ? `Not saved: ${save.error}` : null;
  return (
    <header className="top">
      <div className="mark"><svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M2 10 C 2 4, 10 8, 10 2" fill="none" style={{ stroke: "var(--on-ink)" }} strokeWidth="1.6" strokeLinecap="round" /></svg></div>
      <span className="word">KAutos</span>
      <span className="crumb">
        <span className="muted">/</span>
        <button type="button" className="title-btn">{project.name}<Icon name="chev" /></button>
        <span className="swatch" style={{ background: red ? "var(--tape-red)" : "var(--tape-blue)" }} />
        {red ? "Red alliance" : "Blue alliance"}
      </span>
      <span className="spacer" />
      <span className={error ? "save error" : "save"} role="status" title={error ?? undefined}>{error ?? (save === "saving" ? "Saving" : "Saved")}</span>
      <Button className="ghost icon" aria-label={`Theme: ${label}`} title={`Theme: ${label}`} onClick={() => setTheme(next)}><Icon name={icon} /></Button>
      <Button className="primary"><Icon name="export" />Export Java</Button>
    </header>
  );
}

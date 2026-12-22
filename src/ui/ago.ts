const DAY = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });

/** How long ago something was saved, by the calendar day. */
export function ago(t: number, now: number): string {
  if (now - t < 60_000) return "Now";
  const back = (days: number) => { const d = new Date(now); d.setDate(d.getDate() - days); return d.toDateString() === new Date(t).toDateString(); };
  return back(0) ? "Today" : back(1) ? "Yesterday" : DAY.format(t);
}

/** What to say of the autos in Safari, or null. Others on Apple's engine say Safari too, but put a name of their own before or after it. On a phone or an iPad, which says it is a Mac, Chrome is no way out: it has the same engine. */
export function safariNote(ua: string, touches: number): string | null {
  if (!/Version\/[\d.]+ (Mobile\/\w+ )?Safari\/[\d.]+$/.test(ua)) return null;
  return `Safari may delete these after 7 days without a visit. Save them as files${/Mobile\//.test(ua) || touches > 1 ? "" : ", or use Chrome"}`;
}

const MAC = /Mac|iP(hone|ad|od)/.test(navigator.platform);
/** A shortcut as this computer's keyboard has it: `S` with ⌘ or Ctrl, and Shift. */
export const combo = (key: string, shift = false): string => MAC ? `${shift ? "⇧" : ""}⌘${key}` : `Ctrl+${shift ? "Shift+" : ""}${key}`;

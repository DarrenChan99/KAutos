/** Every browser on Apple's engine says Safari, but only Safari itself also gives a version without another name. */
export const isSafari = (ua: string): boolean => /Version\/[\d.]+.* Safari\//.test(ua) && !/Chrome\//.test(ua);

const MAC = /Mac|iP(hone|ad|od)/.test(navigator.platform);
/** A shortcut as this computer's keyboard has it: `S` with ⌘ or Ctrl, and Shift. */
export const combo = (key: string, shift = false): string => MAC ? `${shift ? "⇧" : ""}⌘${key}` : `Ctrl+${shift ? "Shift+" : ""}${key}`;

import { useLayoutEffect, type RefObject } from "react";

const LEAVE_MS = 240;

/** Leaves a picture of an element behind when it goes, which fades out by the styles of `.leaving`. The element itself is gone at once, so nothing has to wait for it. */
export function useLeave(ref: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const el = ref.current!;
    return () => {
      const parent = el.parentElement;
      if (!parent || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      const copy = el.cloneNode(true) as HTMLElement, all = [copy, ...copy.querySelectorAll<HTMLElement>("*")];
      const was = [el, ...el.querySelectorAll<HTMLElement>("*")];
      all.forEach((c, i) => {
        for (const name of ["id", "role", "data-overlay", "data-row", "data-gap", "aria-label", "tabindex"]) c.removeAttribute(name); // it must not be found, or answer for the real one
        if (c instanceof HTMLSelectElement) c.value = (was[i] as HTMLSelectElement).value;
      });
      copy.classList.add("leaving");
      copy.inert = true;
      copy.setAttribute("aria-hidden", "true");
      const scrolled = was.map((e, i) => [i, e.scrollTop] as const).filter(([, top]) => top > 0);
      if (el instanceof HTMLDialogElement) { // it was in the top layer, over its backdrop
        const back = document.createElement("div");
        back.className = "scrim leaving";
        back.inert = true;
        copy.setAttribute("open", "");
        back.append(copy);
        document.body.append(back);
        setTimeout(() => back.remove(), LEAVE_MS);
      } else {
        parent.append(copy);
        setTimeout(() => copy.remove(), LEAVE_MS);
      }
      for (const [i, top] of scrolled) all[i]!.scrollTop = top;
    };
  }, [ref]);
}

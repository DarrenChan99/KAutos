import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import type { Place } from "./cards";
import { glide, land, mod, pushed, reel, stopped, type Push } from "./reel";

const FOLLOW = 34, SETTLE = 11, SETTLE_MOST = 24; // how stiff the spring is: with the fingers, and to rest
const NEARLY = 0.06; // of a card: from here on the rest of the app may take its time without anyone seeing the deck wait
const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

interface Now { n: number; front: number; h: number; spots: Place[]; editor: boolean; still: boolean; busy: boolean; before: boolean }

/**
 * Turns the deck: with the wheel, or by itself when another trip comes to the front. While it turns it writes the cards' styles itself, frame by frame,
 * and React hears of it when it has all but landed. At rest the styles are React's own. `before`: the start's editor is in front, which is before the first card.
 */
export function useReel(pane: RefObject<HTMLDivElement | null>, now: Now, show: (i: number) => void): void {
  const live = useRef({ now, show }), had = useRef(now), wheel = useRef((_: WheelEvent) => {});
  const s = useRef({ pos: now.front, v: 0, goal: now.front, push: null as Push | null, frame: 0, at: 0, asked: 0 }).current;

  const cards = () => [...pane.current!.querySelectorAll<HTMLElement>(":scope > .card[data-trip]")];
  const paint = () => {
    const { n, h } = live.current.now, spots = reel(n, s.pos, h);
    cards().forEach((el, i) => {
      const q = spots[i], [head, body] = el.children as unknown as [HTMLElement, HTMLElement];
      if (!q) return;
      Object.assign(el.style, { transform: `translateY(${q.y}px)`, height: `${q.h}px`, left: `${q.inset}px`, right: `${q.inset}px`, zIndex: `${q.z}`, opacity: `${q.opacity}`, visibility: q.shown ? "visible" : "hidden" });
      Object.assign(head.style, { opacity: `${q.head}`, top: q.low ? "auto" : "0", bottom: q.low ? "0" : "auto" });
      Object.assign(body.style, { opacity: `${q.body}`, visibility: q.shown && q.body ? "visible" : "hidden" });
    });
  };
  /** Gives the styles back as React left them. */
  const rest = () => {
    cancelAnimationFrame(s.frame);
    s.frame = s.v = s.asked = 0;
    s.pos = s.goal = live.current.now.front;
    const el = pane.current!;
    if (el.dataset.turning === undefined) return;
    cards().forEach((card, i) => {
      const q = live.current.now.spots[i], [head, body] = card.children as unknown as [HTMLElement, HTMLElement];
      if (!q) return;
      Object.assign(card.style, { transform: `translateY(${q.y}px)`, height: `${q.h}px`, left: `${q.inset}px`, right: `${q.inset}px`, zIndex: `${q.z}`, opacity: q.shown ? "" : "0", visibility: q.shown ? "" : "hidden" });
      Object.assign(head.style, { opacity: "", top: "", bottom: "" });
      Object.assign(body.style, { opacity: "", visibility: "" });
      if (i !== live.current.now.front) card.querySelector(".steps")!.scrollTop = 0; // out of sight, ready for next time
    });
    void el.offsetHeight;
    delete el.dataset.turning;
  };
  const step = (t: number) => {
    const { now: { n, front }, show } = live.current, dt = Math.min(1 / 30, Math.max(0, (t - s.at) / 1000));
    s.at = t;
    if (s.push && stopped(s.push, performance.now())) s.push = land(s.push, false);
    const held = !!s.push && !s.push.landed && !s.push.own;
    if (s.push && !s.push.own) s.goal = s.push.goal;
    const off = s.goal - s.pos, stiff = held ? FOLLOW : Math.min(SETTLE_MOST, Math.max(SETTLE, off * s.v > 0 ? s.v / off : 0)); // coming in fast it stops sooner, not further on
    ({ x: s.pos, v: s.v } = calm() ? { x: held ? s.pos : s.goal, v: 0 } : glide(s.pos, s.v, s.goal, stiff, dt));
    const left = Math.abs(s.goal - s.pos), there = mod(Math.round(s.goal), n) === front;
    if (!held && !there && left < NEARLY) {
      if (!s.asked++) show(mod(Math.round(s.goal), n));
      else if (s.asked > 60) { s.push = null; s.goal = front; s.asked = 0; } // it was not to be
    }
    if (!held && there && left < 0.0004 && Math.abs(s.v) < 0.004) return rest();
    if (!calm()) paint();
    s.frame = requestAnimationFrame(step);
  };
  const start = () => {
    if (s.frame) return;
    s.at = performance.now();
    pane.current!.dataset.turning = "";
    s.frame = requestAnimationFrame(step);
  };

  useLayoutEffect(() => {
    const was = had.current, same = was.n === now.n && was.h === now.h && !was.editor && !now.editor && !now.still;
    live.current = { now, show };
    had.current = now;
    if (!same) { s.push = s.push && { ...s.push, own: true }; rest(); } // another stack: the styles' own transitions take it there
    else if (was.front !== now.front) {
      s.asked = 0;
      if (mod(Math.round(s.goal), now.n) !== now.front && (!s.push || s.push.landed || s.push.own)) { // not by the wheel: the short way round
        s.push = null;
        const by = mod(now.front - Math.round(s.pos), now.n);
        s.goal = Math.round(s.pos) + (by > now.n / 2 ? by - now.n : by);
        if (calm()) rest(); else start();
      }
    }
    if (s.frame && !calm()) paint();
    if (!s.frame && was.n === now.n && !calm()) cards().forEach((el, i) => { // one that goes from an end of the stack to the other is out of sight on the way
      const a = was.spots[i]?.peek, b = now.spots[i]?.peek;
      if (a && b && a !== b) el.animate([{ opacity: 1 }, { opacity: 0, offset: 0.12 }, { opacity: 0, offset: 0.55 }, { opacity: now.spots[i]!.shown ? 1 : 0 }], 620);
    });
  });

  // React's own wheel events can't keep the page still.
  wheel.current = e => {
    if (e.ctrlKey || Math.abs(e.deltaX) > Math.abs(e.deltaY) || !e.deltaY || (e.target as Element).closest(".pop")) return; // a pinch, sideways, or a menu's own
    const { now: { n, front, busy, editor, before } } = live.current;
    const list = (e.target as Element).closest<HTMLElement>(".card.front")?.querySelector<HTMLElement>(".steps, .scroll");
    const landing = !s.frame || (mod(Math.round(s.goal), n) === front && Math.abs(s.goal - s.pos) < 0.1); // the last of a turn doesn't keep the steps from scrolling
    const scrolls = !!list && landing && (e.deltaY > 0 ? list.scrollTop + list.clientHeight < list.scrollHeight - 1 : list.scrollTop > 0);
    const at = s.frame ? Math.round(s.goal) : (s.pos = s.goal = front);
    const push = pushed(s.push, at, e.deltaY * (e.deltaMode ? 33 : 1), performance.now(), scrolls || !!list?.closest(".editor")); // an open editor isn't lost to a scroll over it
    s.push = push;
    if (push.own) return;
    e.preventDefault();
    if (n < 2 || busy) return;
    if (!editor) return start();
    s.push = { ...push, own: true };
    show(mod(before ? (e.deltaY > 0 ? 0 : -1) : front + Math.sign(e.deltaY), n));
  };
  useEffect(() => {
    const el = pane.current!, onWheel = (e: WheelEvent) => wheel.current(e);
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => { el.removeEventListener("wheel", onWheel); cancelAnimationFrame(s.frame); s.frame = 0; };
  }, [pane, s]);
}

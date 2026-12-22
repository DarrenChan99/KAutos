import { DisableAction, PickAction, SimSet, spreadDisabled, WaitSim } from "../src/sim/scheduler";

function run(set: SimSet, until = 400) {
  let t = 0;
  while (t <= until) {
    set.tick({ t, dt: 20 });
    t += 20;
  }
}

describe("scheduler", () => {
  it("runs independent actions in parallel", () => {
    const a = new WaitSim("a", 100), b = new WaitSim("b", 100);
    run(new SimSet("s", [a, b]));
    expect([a.startT, b.startT]).toEqual([0, 0]);
  });

  it("same-pass unblocking follows add order", () => {
    for (const [order, expected] of [["ab", 0], ["ba", 20]] as const) {
      const a = new WaitSim("a", 0), b = new WaitSim("b", 0);
      b.deps = [a];
      run(new SimSet("s", order === "ab" ? [a, b] : [b, a]));
      expect(b.startT).toBe(expected);
    }
  });

  it("disabled spreads transitively and is ignored by done", () => {
    const x = new WaitSim("x", 0), y = new WaitSim("y", 0), z = new WaitSim("z", 0), w = new WaitSim("w", 40);
    y.deps = [x];
    z.deps = [y];
    const s = new SimSet("s", [new DisableAction("d", x), x, y, z, w]);
    run(s);
    expect(y.disabled && z.disabled).toBe(true);
    expect(y.started || z.started || x.started).toBe(false);
    expect(s.done).toBe(true);
    expect(s.endT).toBe(40);
  });

  it("spread follows deps outside the set", () => {
    const outside = new WaitSim("o", 0);
    outside.disabled = true;
    const c = new WaitSim("c", 0);
    c.deps = [outside];
    run(new SimSet("s", [c]));
    expect(c.disabled).toBe(true);
  });

  it("spread reaches through a loop, and stops at what waits for nothing disabled", () => {
    const [a, b, after, free, off] = ["a", "b", "after", "free", "off"].map(n => new WaitSim(n, 0)) as [WaitSim, WaitSim, WaitSim, WaitSim, WaitSim];
    a.deps = [b]; b.deps = [a, off]; after.deps = [b];
    const set = [free, a, after, b]; // `off` is outside it
    spreadDisabled(set);
    expect(set.map(x => x.disabled)).toEqual([false, false, false, false]);
    off.disabled = true;
    spreadDisabled(set);
    expect(set.map(x => x.disabled)).toEqual([false, true, true, true]);
  });

  it("PickAction runs only the chosen set", () => {
    const ca = new WaitSim("ca", 20), cb = new WaitSim("cb", 60);
    const pick = new PickAction("p", () => "b", new SimSet("a", [ca]), new SimSet("b", [cb]));
    run(new SimSet("s", [pick]));
    expect(ca.started).toBe(false);
    expect(cb.startT).toBe(0);
    expect(pick.chosen).toBe("b");
    expect(pick.endT).toBe(60);
  });

  it("PickAction chooses once", () => {
    let n = 0;
    const pick = new PickAction("p", () => (n++ ? "b" : "a"), new SimSet("a", [new WaitSim("x", 100)]), new SimSet("b", []));
    run(new SimSet("s", [pick]));
    expect(n).toBe(1);
    expect(pick.chosen).toBe("a");
  });

  it("empty set and pick of empty set are done on first tick", () => {
    const s = new SimSet("s", []);
    expect(s.tick({ t: 0, dt: 20 })).toBe(true);
    expect(s.endT).toBe(0);
    const p = new PickAction("p", () => "a", new SimSet("a", []), new SimSet("b", []));
    expect(p.tick({ t: 0, dt: 20 })).toBe(true);
    expect(p.endT).toBe(0);
  });

  it("a done action stays done", () => {
    const w = new WaitSim("w", 20);
    run(new SimSet("s", [w]));
    expect(w.endT).toBe(20);
    w.tick({ t: 999, dt: 20 });
    expect(w.endT).toBe(20);
  });
});

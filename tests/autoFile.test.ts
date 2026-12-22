import { exportOpMode } from "../src/export/java";
import { newProject, newStep, walk } from "../src/model/project";
import { DEFAULT_SETTINGS, rangeOf, read, SETTINGS, write } from "../src/model/settings";
import type { Project } from "../src/model/types";
import { autoFile, parseAuto } from "../src/share/autoFile";
import { simulate } from "../src/sim/simulate";
import * as fixtures from "./fixtures/projects";

const makers = Object.entries(fixtures) as [string, () => Project][];
const good = (text: string, taken: string[] = []): Project => { const r = parseAuto(text, taken); if (!r.ok) throw new Error(r.reason); return r.project; };
const why = (text: string): string => { const r = parseAuto(text, []); return r.ok ? "accepted" : r.reason; };
/** A file as an agent might write it: only what it has to say. */
const file = (project: object, more: object = {}) => JSON.stringify({ app: "kautos", version: 1, project: { name: "Short", ...project }, ...more });
const steps = (...list: object[]) => file({ steps: list });
const drive = (name: string, x: unknown = 700, more: object = {}) => ({ kind: "drive", name, params: { waypoints: [{ x, y: 2600, deg: 0 }] }, ...more });

describe("a saved auto comes back", () => {
  it.each(makers)("%s: the same run and the same Java", (_, make) => {
    const p = make(), { name, text } = autoFile(p), q = good(text);
    expect(name).toBe(`${p.name}.kautos.json`);
    const [a, b] = [simulate(p), simulate(q)];
    expect(b.mainDoneT).toBe(a.mainDoneT);
    expect(b.events).toEqual(a.events);
    expect(exportOpMode(q)).toBe(exportOpMode(p));
  });
  it("with every setting, option and place it had", () => {
    let p = fixtures.nested();
    for (const row of SETTINGS.flatMap(s => s.rows)) row.at.forEach((path, i) => { const { min, max } = rangeOf(p, row, i); p = write(p, path, row.whole ? min : min + (max - min) * 0.3); });
    p = { ...p, alliance: "BLUE", start: { x: 0, y: p.field.size, deg: 0.1 }, tripColors: { 2: "#a1b2c3" } };
    const at = { x: 700, y: 900, deg: -179.9 };
    p.steps.push(
      { ...newStep(p, "drive"), name: "full", note: "slow here", params: { waypoints: [{ ...at, pose: "GARDEN_POS" }], follower: "legacy", timeoutMs: 1, finalRadiusMm: 5, angleLockDeg: 180, planStart: at } } as Project["steps"][number],
      { ...newStep(p, "flower"), name: "bloom", params: { flower: 2, intakeTimeMs: 0, intakePose: at, flowerSideOnly: false, planStart: at } } as Project["steps"][number],
      { ...newStep(p, "shoot"), name: "fire", params: { target: "B", readyTimeoutMs: 500, shootTimeMs: 700, gateMs: 900 } } as Project["steps"][number], // a gate above a limit lowered later
      { ...newStep(p, "arm"), name: "lift", params: { pos: "HOVER", waitBeforeMs: 10, waitAfterMs: 20 } } as Project["steps"][number],
    );
    const q = good(autoFile(p).text);
    expect({ ...q, id: p.id, updatedAt: p.updatedAt }).toEqual(p);
  });
  it("from a field made smaller, whose named places now lie outside it", () => {
    expect(good(autoFile({ ...write(newProject("Small"), "field.size", 3000), start: { x: 100, y: 100, deg: 0 } }).text).poses).toEqual(newProject().poses);
  });
  it("as an auto of its own: a new id, and a free name", () => {
    const p = fixtures.tipOnce(), { text } = autoFile(p);
    expect(good(text).id).not.toBe(p.id);
    expect(good(text, ["TipOnce", "TipOnce2"]).name).toBe("TipOnce3");
  });
});

describe("a short file", () => {
  it("gets what a new auto and new steps have", () => {
    const q = good(steps(drive("go"), { kind: "wait" }, { kind: "wait" }, { kind: "intake", name: "suck" })), fresh = newProject();
    expect(q).toMatchObject({ alliance: "RED", start: fresh.start, park: fresh.park, poses: fresh.poses, ...DEFAULT_SETTINGS });
    expect(q.steps.map(s => s.name)).toEqual(["go", "wait1", "wait2", "suck"]);
    expect(q.steps[0]).toMatchObject({ after: { mode: "prev" }, params: { follower: "adaptive", finalRadiusMm: 50, angleLockDeg: 5 } });
    expect(q.steps[3]).toMatchObject({ params: { side: "back", timeMs: 1500 } });
    expect(new Set(q.steps.map(s => s.id)).size).toBe(4);
  });
  it("can name the steps it waits for, and stops with", () => {
    const q = good(steps(drive("go"), { kind: "intake", name: "suck", after: { mode: "withPrev" }, params: { stopAfter: "go" } }, { kind: "wait", name: "rest", after: { mode: "custom", ids: ["go", "suck", "go"] } }));
    const [go, suck, rest] = q.steps;
    expect(suck!.params).toEqual({ side: "back", stopAfter: go!.id });
    expect(rest!.after).toEqual({ mode: "custom", ids: [go!.id, suck!.id] });
  });
  it("keeps no id that could be mistaken for something else", () => {
    const q = good(steps(drive("go", 700, { id: "__proto__" }), { kind: "pickBySide", name: "side", id: "constructor", after: { mode: "custom", ids: ["__proto__"] } }));
    expect(q.steps.map(s => /^[0-9a-f-]{36}$/.test(s.id))).toEqual([true, true]);
    expect(q.steps[1]!.after).toEqual({ mode: "custom", ids: [q.steps[0]!.id] });
  });
  it("can sit in one code block, with prose around it", () => {
    for (const fence of ["```", "````json", "~~~"]) expect(good(`Here it is:\r\n\r\n${fence}\r\n${steps(drive("go"))}\r\n${/^[`~]+/.exec(fence)![0]}\r\nMissing: { nothing }`).steps).toHaveLength(1);
  });
  it("loses keys KAutos doesn't know, __proto__ among them", () => {
    const q = good(`{"app":"kautos","version":1,"__proto__":{"bad":1},"project":{"name":"Short","extra":1,"__proto__":{"alliance":"BLUE"},"tripColors":{"__proto__":"#ffffff"},"steps":[{"kind":"wait","name":"rest","params":{"ms":5,"__proto__":{"ms":9},"speed":3}}]}}`);
    expect(q.alliance).toBe("RED");
    expect(q.steps[0]!.params).toEqual({ ms: 5 });
    expect(JSON.stringify(q)).not.toMatch(/extra|speed|__proto__/);
    expect(({} as { bad?: number }).bad).toBeUndefined();
  });
  it("has its texts on one line, without marks that hide what is written", () => {
    const [s] = good(steps({ kind: "section", name: "trip", params: { description: " one\ntwo\u202e three\u0000 " } })).steps;
    expect(s!.params).toEqual({ description: "one two three" });
  });
  it("may turn past half a circle, which is the same heading", () => {
    expect(good(file({ start: { x: 1, y: 2, deg: 270 } })).start.deg).toBe(-90);
  });
});

describe("what is refused, and why", () => {
  const deep = (n: number): object => n === 0 ? { kind: "wait" } : { kind: "section", name: `s${n}`, children: [deep(n - 1)] };
  const cases: [string, string, string | RegExp][] = [
    ["nothing", "  ", "There is nothing to import"],
    ["prose", "Sorry, I can't do that", /^This isn't valid JSON: /],
    ["cut short", steps(drive("go")).slice(0, -9), /^This isn't valid JSON: /],
    ["a bare NaN", steps(drive("go", 1)).replace('"x":1', '"x":NaN'), /^This isn't valid JSON: /],
    ["two code blocks", "```json\n{}\n```\nor\n```json\n{}\n```", "There are 2 code blocks. Paste only the one with the auto"],
    ["other JSON", '{"name":"package","version":"1.0.0"}', "This isn't a KAutos auto"],
    ["a list", "[]", "This isn't a KAutos auto"],
    ["a newer file", file({}, { version: 2 }), "This file is from a newer KAutos. Reload this page and try again"],
    ["over 1 MB", " ".repeat(1024 * 1024 + 1), "This is over 1 MB, which is too big for an auto"],
    ["a name", file({ name: "my auto" }), 'The name "my auto" can\'t be used. Use UpperCamelCase letters and digits'],
    ["an alliance", file({ alliance: "GREEN" }), 'alliance must be "RED" or "BLUE"'],
    ["a start off the field", file({ start: { x: 1, y: -5, deg: 0 } }), "y must be between 0 and 3606.8 in start"],
    ["a setting", file({ robot: { vMax: 9000 } }), "Top speed (robot.vMax) must be between 300 and 3000"],
    ["a setting that isn't a number", file({ robot: { vMax: "fast" } }), "Top speed (robot.vMax) must be a number"],
    ["part of a ball", file({ robot: { capacity: 2.5 } }), "Balls the robot holds (robot.capacity) must be a whole number"],
    ["a start delay", file({ startDelayMs: 30001 }), "Start delay (startDelayMs) must be between 0 and 30000"],
    ["a side whose ends are swapped", file({ field: { loadingZone: { x0: 500, x1: 200 } } }), "Loading zone, x (field.loadingZone.x0) must be between 0 and 200"],
    ["flowers out of order", file({ field: { flowers: [{ id: 2 }] } }), "field.flowers must list flowers 1 to 4 in order"],
    ["settings of the wrong shape", file({ field: { cellA: 5 } }), "field.cellA must be an object"],
    ["a pose twice", file({ poses: [{ name: "P1", x: 1, y: 1, deg: 0 }, { name: "P1", x: 2, y: 1, deg: 0 }] }), 'The pose "P1" is there twice'],
    ["a pose's name", file({ poses: [{ name: "p1", x: 1, y: 1, deg: 0 }] }), 'The pose name "p1" can\'t be used. Use UPPER_SNAKE_CASE, starting with a letter'],
    ["a trip colour", file({ tripColors: { 1: "url(//x)" } }), "The colour of trip 1 must be like #a1b2c3"],
    ["steps that aren't a list", file({ steps: {} }), "steps must be a list"],
    ["a step that isn't one", steps(5 as unknown as object), "Step 1 must be an object"],
    ["an unknown kind", steps({ kind: "fly", name: "up" }), 'Step "up": there is no kind "fly". Use drive, shoot, intake, flower, pivot, wait, arm, look, section, pickByHive or pickBySide'],
    ["a kind every object has", steps({ kind: "constructor" }), /^Step 1: there is no kind "constructor"/],
    ["a point off the field", steps(drive("drive2", 4000)), 'Step "drive2": x must be between 0 and 3606.8 in point 1'],
    ["infinity", steps(drive("go", 1)).replace('"x":1', '"x":1e999'), 'Step "go": x must be a number in point 1'],
    ["a NaN that was stored", steps(drive("go", NaN)), 'Step "go": x must be a number in point 1'],
    ["a pose nobody has", steps({ kind: "drive", name: "go", params: { waypoints: [{ x: 1, y: 1, deg: 0, pose: "NOWHERE" }] } }), 'Step "go": there is no pose "NOWHERE" in point 1'],
    ["a time", steps({ kind: "wait", name: "rest", params: { ms: -1 } }), 'Step "rest": ms must be between 0 and 30000'],
    ["a null", steps({ kind: "shoot", name: "fire", params: { shootTimeMs: null } }), 'Step "fire": shootTimeMs must be a number'],
    ["a choice", steps({ kind: "flower", name: "bloom", params: { flower: 3 } }), 'Step "bloom": flower must be 1 or 2'],
    ["a name used twice", steps({ kind: "wait", name: "rest" }, { kind: "section", name: "trip", children: [{ kind: "wait", name: "rest" }] }), 'Step "rest": "rest" is already used'],
    ["a reserved name", steps({ kind: "wait", name: "driveTrain" }), 'Step "driveTrain": "driveTrain" is reserved'],
    ["waiting for a step elsewhere", steps({ kind: "wait", name: "rest" }, { kind: "section", name: "trip", children: [{ kind: "wait", name: "nap", after: { mode: "custom", ids: ["rest"] } }] }), 'Step "nap": after names "rest", which isn\'t a step in the same list'],
    ["stopping with a step elsewhere", steps({ kind: "intake", name: "suck", params: { stopAfter: "gone" } }), 'Step "suck": stopAfter names "gone", which isn\'t a step in the same list'],
    ["waiting for itself", steps({ kind: "wait", name: "rest", after: { mode: "custom", ids: ["rest"] } }), 'Step "rest": after names the step itself'],
    ["a name that means two steps", steps({ kind: "wait", name: "one", id: "two" }, { kind: "wait", name: "two" }, { kind: "wait", name: "nap", after: { mode: "custom", ids: ["two"] } }), 'Step "nap": after names "two", which is two different steps'],
    ["an intake that couldn't stop", steps(drive("go"), { kind: "intake", name: "suck", params: { stopAfter: "go" } }), 'Step "suck": it can\'t stop when "go" ends, because the intake doesn\'t run until then'],
    ["deep nesting", steps(deep(11)), /more than 10 deep$/],
    ["very deep nesting", `{"app":"kautos","version":1,"project":{"steps":${'[{"kind":"section","children":'.repeat(20000)}[]${"}]".repeat(20000)}}}`, /more than 10 deep$|^This isn't valid JSON/],
    ["too many steps", steps(...Array.from({ length: 301 }, () => ({ kind: "wait" }))), "This has more than 300 steps"],
  ];
  it.each(cases)("%s", (_, text, reason) => {
    if (typeof reason === "string") expect(why(text)).toBe(reason); else expect(why(text)).toMatch(reason);
  });
});

it("takes the largest auto it allows without a long wait", () => {
  const points = Array.from({ length: 200 }, (_, i) => ({ x: i * 10, y: 100 + (i % 2) * 900, deg: 0 }));
  const from = performance.now(), q = good(steps(...Array.from({ length: 300 }, (_, i) => i % 2 ? { kind: "wait", params: { ms: 0 } } : { kind: "drive", params: { waypoints: points } })));
  let n = 0;
  walk(q.steps, () => { n++; });
  expect(n).toBe(300);
  expect(performance.now() - from).toBeLessThan(3000);
});

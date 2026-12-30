import { exportOpMode } from "../src/export/java";
import { newProject, newStep, walk } from "../src/model/project";
import { DEFAULT_SETTINGS, rangeOf, read, SETTINGS, write } from "../src/model/settings";
import type { Project } from "../src/model/types";
import { autoFile, parseAuto, RULES } from "../src/share/autoFile";
import { simulate } from "../src/sim/simulate";
import * as fixtures from "./fixtures/projects";

const makers = Object.entries(fixtures) as [string, () => Project][];
const good = (text: string, taken: string[] = []): Project => { const r = parseAuto(text, taken); if (!r.ok) throw new Error(r.reason); return r.project; };
const why = (text: string): string => { const r = parseAuto(text, []); return r.ok ? "accepted" : r.reason; };
/** A file as an agent might write it: only what it has to say. */
const START = { x: 700, y: 3000, deg: 0 };
const file = (project: object, more: object = {}) => JSON.stringify({ app: "kautos", version: 1, project: { name: "Short", start: START, steps: [], ...project }, ...more });
const note = (text: string) => { const r = parseAuto(text, []); if (!r.ok) throw new Error(r.reason); return r.note; };
const REST = { kind: "wait", params: { ms: 500 } };
const steps = (...list: object[]) => file({ steps: list });
const drive = (name: string, x: unknown = 700, more: object = {}) => ({ kind: "drive", name, params: { waypoints: [{ x, y: 2600, deg: 0 }] }, ...more });

describe("a saved auto comes back", () => {
  it.each(makers)("%s: the same run and the same Java", (_, make) => {
    const p = make(), { name, text } = autoFile(p), q = good(text);
    expect(name).toBe(`${p.name}.kautos.json`);
    const [a, b] = [simulate(p), simulate(q)];
    expect(b.mainDoneT).toBe(a.mainDoneT);
    expect(b.events).toEqual(a.events);
    expect(note(text)).toBeUndefined();
    expect(exportOpMode(q)).toBe(exportOpMode(p));
  });
  it("with every kind of step, setting, option and place it had", () => {
    let p = fixtures.nested();
    for (const row of SETTINGS.flatMap(s => s.rows)) row.at.forEach((path, i) => { const { min, max } = rangeOf(p, row, i); p = write(p, path, row.whole ? min : min + (max - min) * 0.3); });
    p = { ...p, alliance: "BLUE", start: { x: 0, y: p.field.size, deg: 0.1 }, tripColors: { 2: "#a1b2c3" } };
    const at = { x: 700, y: 900, deg: -179.9 };
    p.steps.push(
      { ...newStep(p, "drive"), name: "full", note: "slow here", params: { waypoints: [{ ...at, pose: "GARDEN_POS" }], follower: "legacy", timeoutMs: 1, finalRadiusMm: 5, angleLockDeg: 180, planStart: at } } as Project["steps"][number],
      { ...newStep(p, "flower"), name: "bloom", params: { flower: 2, intakeTimeMs: 0, intakePose: at, flowerSideOnly: false, planStart: at } } as Project["steps"][number],
      { ...newStep(p, "shoot"), name: "fire", params: { target: "B", readyTimeoutMs: 500, shootTimeMs: 700, gateMs: 900, raise: "back" } } as Project["steps"][number], // a gate above a limit lowered later
      { ...newStep(p, "spinUp"), name: "early", params: { cell: "B", pose: at } } as Project["steps"][number],
      { ...newStep(p, "arm"), name: "lift", params: { pos: "HOVER", waitBeforeMs: 10, waitAfterMs: 20 } } as Project["steps"][number],
      { ...newStep(p, "intake"), name: "suck", params: { side: "both", timeMs: 40 } } as Project["steps"][number],
      { ...newStep(p, "pivot"), name: "raise", params: { side: "front", pos: "up" } } as Project["steps"][number],
      { ...newStep(p, "look"), name: "peek", params: { cell: "B", timeoutMs: 50 } } as Project["steps"][number],
    );
    const text = autoFile(p).text;
    for (const kind of Object.keys(RULES)) expect(text).toContain(`"kind": "${kind}"`);
    const q = good(text);
    expect({ ...q, id: p.id, updatedAt: p.updatedAt }).toEqual(p);
  });
  it("from a field made smaller since, with places now outside it", () => {
    const p = write(fixtures.nested(), "field.size", 3000), out = { x: 3500, y: 3500, deg: 0 };
    p.start = p.park = out;
    p.steps.push({ ...newStep(p, "drive"), params: { ...newStep(p, "drive").params, waypoints: [out], planStart: out } } as Project["steps"][number]);
    const q = good(autoFile(p).text);
    expect({ ...q, id: p.id, updatedAt: p.updatedAt }).toEqual(p);
  });
  it("as an auto of its own: a new id, and a free name", () => {
    const p = fixtures.tipOnce(), { text } = autoFile(p);
    expect(good(text).id).not.toBe(p.id);
    expect(good(text, ["TipOnce", "TipOnce2"]).name).toBe("TipOnce3");
  });
});

describe("a short file", () => {
  it("gets what a new auto and new steps have", () => {
    const q = good(steps(drive("go"), REST, REST, { kind: "intake", name: "suck" })), fresh = newProject();
    expect(q).toMatchObject({ alliance: "RED", start: START, park: fresh.park, poses: fresh.poses, ...DEFAULT_SETTINGS });
    expect(q.steps.map(s => s.name)).toEqual(["go", "wait1", "wait2", "suck"]);
    expect(q.steps[0]).toMatchObject({ after: { mode: "prev" }, params: { follower: "adaptive", finalRadiusMm: 50, angleLockDeg: 5 } });
    expect(q.steps[3]).toMatchObject({ params: { side: "back", timeMs: 1500 } });
    expect(new Set(q.steps.map(s => s.id)).size).toBe(4);
  });
  it("can name the steps it waits for, and stops with", () => {
    const q = good(steps(drive("go"), { kind: "intake", name: "suck", after: { mode: "withPrev" }, params: { stopAfter: "go" } }, { ...REST, name: "rest", after: { mode: "custom", ids: ["go", "suck", "go"] } }));
    const [go, suck, rest] = q.steps;
    expect(suck!.params).toEqual({ side: "back", stopAfter: go!.id });
    expect(rest!.after).toEqual({ mode: "custom", ids: [go!.id, suck!.id] });
  });
  it("keeps no id that could be mistaken for something else", () => {
    const q = good(steps(drive("go", 700, { id: "__proto__" }), { kind: "pickBySide", name: "side", id: "constructor", after: { mode: "custom", ids: ["__proto__"] }, branches: { a: [], b: [] } }));
    expect(q.steps.map(s => /^[0-9a-f-]{36}$/.test(s.id))).toEqual([true, true]);
    expect(q.steps[1]!.after).toEqual({ mode: "custom", ids: [q.steps[0]!.id] });
  });
  it("can sit in one code block, with prose around it", () => {
    for (const fence of ["```", "````json", "~~~"]) expect(good(`Here it is:\r\n\r\n${fence}\r\n${steps(drive("go"))}\r\n${/^[`~]+/.exec(fence)![0]}\r\nMissing: { nothing }`).steps).toHaveLength(1);
  });
  it("may have texts that look like keys written twice", () => {
    const description = '{"x": 1, "x": 2} \\" "x": \\';
    expect(good(steps({ kind: "section", name: "trip", params: { description }, children: [drive("go"), drive("back")] })).steps[0]!.params).toEqual({ description });
    expect(note(steps({ kind: "section", name: "trip", params: { description: "\\\"a".repeat(200000) }, children: [] }))).toMatch(/^The file has no park/);
  });
  it("may leave lists empty, if it writes them", () => {
    expect(good(steps({ kind: "drive", name: "go", params: { waypoints: [] } }, { kind: "section", name: "trip", children: [] }, { kind: "pickBySide", name: "side", branches: { a: [], b: [] } })).steps).toHaveLength(3);
  });
  it("says what it got that whoever wrote it may not expect", () => {
    const park = { x: 1, y: 2, deg: 3 }, at = (name: string, x: number) => ({ name, x, y: 3401.89, deg: 0 });
    expect(note(file({ alliance: "RED" }))).toBe("The file has no park position, so this auto has the usual one: x 309.12, y 1271.89, heading 180.");
    expect(note(file({ park, alliance: "RED" }))).toBeUndefined();
    expect(note(file({ park, alliance: "RED", poses: [at("GARDEN_POS", 259.12), at("MINE", 5)] }))).toBeUndefined();
    expect(note(file({ park, alliance: "RED", poses: [at("GARDEN_POS", 300)] }))).toBe("GARDEN_POS isn't where it is on this computer. This auto keeps the numbers from the file.");
    expect(note(file({ poses: [at("GARDEN_POS", 300), at("GARDEN_APPROACH_POS", 5)] }))).toMatch(/^The file has no park position.* GARDEN_POS and GARDEN_APPROACH_POS aren't where they are on this computer\. This auto/);
  });
  it("has its texts on one line, without marks that hide what is written", () => {
    const [s] = good(steps({ kind: "section", name: "trip", children: [], params: { description: " one\ntwo\u202e three\u0000 " } })).steps;
    expect(s!.params).toEqual({ description: "one two three" });
  });
  it("may turn past half a circle, which is the same heading", () => {
    expect(good(file({ start: { x: 1, y: 2, deg: 270 } })).start.deg).toBe(-90);
  });
});

it("the note says which choices the file left to KAutos, by step", () => {
  const park = { x: 1, y: 2, deg: 3 }, left = (...list: object[]) => note(file({ park, alliance: "BLUE", steps: list }));
  expect(note(file({ park }))).toBe("The file leaves out some choices, so check them: alliance Red.");
  expect(left({ kind: "shoot" }, { kind: "shoot" }, { kind: "pivot", name: "lift", params: { pos: "up" } }, { kind: "pickByHive", branches: { a: [{ kind: "look" }], b: [] } }))
    .toBe("The file leaves out some choices, so check them: target auto (shoot1 and shoot2), side back (lift) and cell A (pickByHive1 and look1).");
  expect(left(...Array.from({ length: 5 }, () => ({ kind: "arm" })))).toBe("The file leaves out some choices, so check them: pos DOWN (arm1, arm2 and 3 more).");
  expect(left({ kind: "shoot", params: { target: "auto" } })).toBeUndefined();
});

describe("what is refused, and why", () => {
  const deep = (n: number): object => n === 0 ? REST : { kind: "section", name: `s${n}`, children: [deep(n - 1)] };
  const cases: [string, string, string | RegExp][] = [
    ["nothing", "  ", "There is nothing to import"],
    ["prose", "Sorry, I can't do that", /^This isn't valid JSON: /],
    ["cut short", steps(drive("go")).slice(0, -9), /^This isn't valid JSON: /],
    ["a bare NaN", steps(drive("go", 1)).replace('"x":1', '"x":NaN'), /^This isn't valid JSON: /],
    ["two code blocks", "```json\n{}\n```\nor\n```json\n{}\n```", "There are 2 code blocks. Paste only the one with the auto"],
    ["other JSON", '{"name":"package","version":"1.0.0"}', "This isn't a KAutos auto"],
    ["a list", "[]", "This isn't a KAutos auto"],
    ["a newer auto in a file", file({ version: 2 }), "This file is from a newer KAutos. Reload this page and try again"],
    ["a newer file", file({}, { version: 2 }), "This file is from a newer KAutos. Reload this page and try again"],
    ["over 1 MB", " ".repeat(1024 * 1024 + 1), "This is over 1 MB, which is too big for an auto"],
    ["a name", file({ name: "my auto" }), 'The name "my auto" can\'t be used. Use UpperCamelCase letters and digits'],
    ["an alliance", file({ alliance: "GREEN" }), 'alliance must be "RED" or "BLUE"'],
    ["a start off the field", file({ start: { x: 1, y: -5, deg: 0 } }), "y must be between 0 and 4000 in start"],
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
    ["an unknown kind", steps({ kind: "fly", name: "up" }), 'Step "up": there is no kind "fly". Use drive, shoot, spinUp, intake, flower, pivot, wait, arm, look, section, pickByHive or pickBySide'],
    ["a kind every object has", steps({ kind: "constructor" }), /^Step 1: there is no kind "constructor"/],
    ["a point off the field", steps(drive("drive2", 4001)), 'Step "drive2": x must be between 0 and 4000 in point 1'],
    ["infinity", steps(drive("go", 1)).replace('"x":1', '"x":1e999'), 'Step "go": x must be a number in point 1'],
    ["a NaN that was stored", steps(drive("go", NaN)), 'Step "go": x must be a number in point 1'],
    ["a pose nobody has", steps({ kind: "drive", name: "go", params: { waypoints: [{ x: 1, y: 1, deg: 0, pose: "NOWHERE" }] } }), 'Step "go": there is no pose "NOWHERE" in point 1'],
    ["a time", steps({ kind: "wait", name: "rest", params: { ms: -1 } }), 'Step "rest": ms must be between 0 and 30000'],
    ["a null", steps({ kind: "shoot", name: "fire", params: { shootTimeMs: null } }), 'Step "fire": shootTimeMs must be a number'],
    ["a choice", steps({ kind: "flower", name: "bloom", params: { flower: 3 } }), 'Step "bloom": flower must be 1 or 2'],
    ["a name used twice", steps({ ...REST, name: "rest" }, { kind: "section", name: "trip", children: [{ ...REST, name: "rest" }] }), 'Step "rest": "rest" is already used'],
    ["a reserved name", steps({ ...REST, name: "driveTrain" }), 'Step "driveTrain": "driveTrain" is reserved'],
    ["waiting for a step elsewhere", steps({ ...REST, name: "rest" }, { kind: "section", name: "trip", children: [{ ...REST, name: "nap", after: { mode: "custom", ids: ["rest"] } }] }), 'Step "nap": after names "rest", which isn\'t a step in the same list'],
    ["stopping with a step elsewhere", steps({ kind: "intake", name: "suck", params: { stopAfter: "gone" } }), 'Step "suck": stopAfter names "gone", which isn\'t a step in the same list'],
    ["waiting for itself", steps({ ...REST, name: "rest", after: { mode: "custom", ids: ["rest"] } }), 'Step "rest": after names the step itself'],
    ["a name that means two steps", steps({ ...REST, name: "one", id: "two" }, { ...REST, name: "two" }, { ...REST, name: "nap", after: { mode: "custom", ids: ["two"] } }), 'Step "nap": after names "two", which is two different steps'],
    ["an intake that couldn't stop", steps(drive("go"), { kind: "intake", name: "suck", params: { stopAfter: "go" } }), 'Step "suck": it can\'t stop when "go" ends, because the intake doesn\'t run until then'],
    ["deep nesting", steps(deep(11)), /more than 10 deep$/],
    ["very deep nesting", `{"app":"kautos","version":1,"project":{"start":{"x":1,"y":1,"deg":0},"steps":${'[{"kind":"section","children":'.repeat(20000)}[]${"}]".repeat(20000)}}}`, /more than 10 deep$|^This isn't valid JSON/],
    ["too many steps", steps(...Array.from({ length: 301 }, () => REST)), "This has more than 300 steps"],
  ];
  // Each of these once came in as a different auto, without a word.
  const go = { kind: "drive", name: "go" }, points = [{ x: 1, y: 1, deg: 0 }], bare = (project: object) => JSON.stringify({ app: "kautos", version: 1, project: { name: "Short", ...project } });
  const unknown: [string, string, string][] = [
    ["Start", bare({ Start: START }), '"Start" isn\'t a KAutos setting. Did you mean "start"?'],
    ["startDelay", file({ startDelay: 5 }), '"startDelay" isn\'t a KAutos setting. Did you mean "startDelayMs"?'],
    ["timeout", steps({ ...go, params: { waypoints: points, timeout: 5 } }), 'Step "go": "timeout" isn\'t a KAutos setting. Did you mean "timeoutMs"?'],
    ["finalRadius", steps({ ...go, params: { waypoints: points, finalRadius: 5 } }), 'Step "go": "finalRadius" isn\'t a KAutos setting. Did you mean "finalRadiusMm"?'],
    ["a typing mistake", steps({ ...go, params: { waypionts: points } }), 'Step "go": "waypionts" isn\'t a KAutos setting. Did you mean "waypoints"?'],
    ["waypoints beside params", steps({ ...go, waypoints: points }), 'Step "go": "waypoints" belongs inside "params"'],
    ["ms beside params", steps({ kind: "wait", name: "rest", ms: 5 }), 'Step "rest": "ms" belongs inside "params"'],
    ["after inside params", steps({ ...REST, name: "rest", params: { ms: 5, after: { mode: "none" } } }), 'Step "rest": "after" belongs beside "params"'],
    ["dependsOn", steps({ ...REST, name: "rest", dependsOn: ["go"] }), 'Step "rest": "dependsOn" isn\'t a KAutos setting'],
    ["two near matches", steps({ kind: "intake", name: "suck", time: 5 }), 'Step "suck": "time" isn\'t a KAutos setting'],
    ["ids with another mode", steps(drive("go"), { ...REST, name: "rest", after: { mode: "prev", ids: ["go"] } }), 'Step "rest": after.ids is only for the mode "custom"'],
    ["a key in after", steps({ ...REST, name: "rest", after: { mode: "none", step: 1 } }), 'Step "rest": "step" isn\'t a KAutos setting in after'],
    ["up and down", steps({ kind: "pickByHive", name: "hive", branches: { up: [], down: [] } }), 'Step "hive": "up" isn\'t a KAutos setting in branches'],
    ["steps inside a section", steps({ kind: "section", name: "trip", steps: [REST] }), 'Step "trip": "steps" isn\'t a KAutos setting'],
    ["children of a step that has none", steps({ ...REST, name: "rest", children: [REST] }), 'Step "rest": "children" isn\'t a setting of this kind of step'],
    ["a value of another kind", steps({ kind: "shoot", name: "fire", params: { finalRadiusMm: 50 } }), 'Step "fire": "finalRadiusMm" isn\'t a setting of this kind of step'],
    ["a value of another kind, beside params", steps({ ...go, ms: 5 }), 'Step "go": "ms" isn\'t a setting of this kind of step'],
    ["a key in a point", steps({ ...go, params: { waypoints: [{ x: 1, y: 1, deg: 0, angle: 5 }] } }), 'Step "go": "angle" isn\'t a KAutos setting in point 1'],
    ["a key in a pose", file({ start: { ...START, X: 5 } }), '"X" isn\'t a KAutos setting in start. Did you mean "x"?'],
    ["a key in a named pose", file({ poses: [{ name: "P1", x: 1, y: 1, deg: 0, theta: 1 }] }), '"theta" isn\'t a KAutos setting in the pose P1'],
    ["a key in robot", file({ robot: { vmax: 2000 } }), '"vmax" isn\'t a KAutos setting in robot. Did you mean "vMax"?'],
    ["a key deep in field", file({ field: { flowers: [{ p: { x: 5, z: 1 } }] } }), '"z" isn\'t a KAutos setting in field.flowers.0.p'],
    ["a fifth flower", file({ field: { flowers: [{}, {}, {}, {}, {}] } }), "field.flowers has more than 4 entries"],
    ["a robot number beside robot", file({ vMax: 2000 }), '"vMax" belongs inside "robot"'],
    ["a trip that isn't a number", file({ tripColors: { first: "#a1b2c3" } }), '"first" isn\'t a KAutos setting in tripColors'],
    ["a key at the top", file({}, { author: "me" }), '"author" isn\'t a KAutos setting'],
    ["the project's key at the top", file({}, { steps: [] }), '"steps" belongs inside "project"'],
    ["__proto__", file({}).replace('"name"', '"__proto__":{"alliance":"BLUE"},"name"'), '"__proto__" isn\'t a KAutos setting'],
    ["constructor", steps({ ...REST, name: "rest", params: { constructor: 1 } }), 'Step "rest": "constructor" isn\'t a KAutos setting'],
    ["no start", bare({}), '"start" is missing'],
    ["no steps", bare({ start: START }), '"steps" is missing'],
    ["a key written twice", steps(drive("go", 1)).replace('"x":1', '"x":1,"x":2'), 'The key "x" is written twice in the same place'],
    ["a key written twice, once in disguise", file({}).replace('"name"', '"n\\u0061me" : "Other","name"'), 'The key "name" is written twice in the same place'],
    ["no waypoints", steps(go), 'Step "go": "waypoints" is missing'],
    ["no ms", steps({ kind: "wait", name: "rest" }), 'Step "rest": "ms" is missing'],
    ["no children", steps({ kind: "section", name: "trip" }), 'Step "trip": "children" is missing'],
    ["no branches", steps({ kind: "pickByHive", name: "hive" }), 'Step "hive": "branches" is missing'],
    ["one side only", steps({ kind: "pickBySide", name: "side", branches: { a: [] } }), 'Step "side": "b" is missing in branches'],
  ];
  it.each(unknown)("%s", (_, text, reason) => { expect(why(text)).toBe(reason); });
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

describe("an auto whose robot isn't placed yet", () => {
  it("comes back so, and says it in one way only", () => {
    expect(good(autoFile({ ...newProject(), unplaced: true }).text).unplaced).toBe(true);
    for (const v of [false, null, 1, "true"]) expect(why(file({ unplaced: v }))).toBe("unplaced must be true");
  });
  it("can't have steps: they would start from a place nobody chose", () => {
    expect(why(file({ unplaced: true, steps: [REST] }))).toBe("This auto has steps, but its robot isn't placed yet. Leave out \"unplaced\" if start is right");
  });
});

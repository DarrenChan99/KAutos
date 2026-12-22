import { ago } from "../src/ui/ago";

const at = (day: number, h: number, min = 0, s = 0) => new Date(2026, 11, day, h, min, s).getTime();

it("says when in as few words as it can", () => {
  const now = at(21, 15);
  expect(ago(now - 30_000, now)).toBe("Now");
  expect(ago(at(21, 12), now)).toBe("Today");
  expect(ago(at(20, 9), now)).toBe("Yesterday");
  expect(ago(at(12, 9), now)).toBe("Dec 12");
});
it("goes by the calendar day around midnight", () => {
  const now = at(21, 0, 5);
  expect(ago(at(20, 23, 58), now)).toBe("Yesterday");
  expect(ago(at(19, 23, 58), now)).toBe("Dec 19");
  expect(ago(at(20, 23, 59, 40), at(21, 0, 0, 10))).toBe("Now");
});
it("a clock that was set back is no matter", () => expect(ago(at(22, 9), at(21, 15))).toBe("Now"));

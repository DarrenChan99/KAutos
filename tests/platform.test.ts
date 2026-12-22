import { safariNote } from "../src/ui/platform";

const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)", PHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)";
const SAVE = "Safari may delete these after 7 days without a visit. Save them as files", OR_CHROME = `${SAVE}, or use Chrome`;
it.each([
  ["Safari on a Mac", `${MAC} Version/18.0 Safari/605.1.15`, 0, OR_CHROME],
  ["Safari on a phone", `${PHONE} Version/18.0 Mobile/15E148 Safari/604.1`, 5, SAVE],
  ["Safari on an iPad, which says it is a Mac", `${MAC} Version/18.0 Safari/605.1.15`, 5, SAVE],
  ["Edge on a phone", `${PHONE} Version/18.0 EdgiOS/140.0.0.0 Mobile/15E148 Safari/604.1`, 5, null],
  ["DuckDuckGo on a phone", `${PHONE} Version/18.0 Mobile/15E148 DuckDuckGo/7 Safari/605.1.15`, 5, null],
  ["a newer DuckDuckGo", `${PHONE} Version/18.0 Mobile/15E148 Safari/604.1 Ddg/18.0`, 5, null],
  ["Chrome on a Mac", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36", 0, null],
  ["Chrome on a phone", `${PHONE} CriOS/140.0.0.0 Mobile/15E148 Safari/604.1`, 5, null],
  ["an Android web view", "Mozilla/5.0 (Linux; Android 15; Pixel 9; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/140.0.0.0 Mobile Safari/537.36", 5, null],
])("%s", (_, ua, touches, note) => expect(safariNote(ua, touches)).toBe(note));

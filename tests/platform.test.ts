import { isSafari } from "../src/ui/platform";

const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)", PHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)";
it.each([
  ["Safari on a Mac", `${MAC} Version/18.0 Safari/605.1.15`, true],
  ["Safari on a phone", `${PHONE} Version/18.0 Mobile/15E148 Safari/604.1`, true],
  ["Chrome on a Mac", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36", false],
  ["Chrome on a phone", `${PHONE} CriOS/140.0.0.0 Mobile/15E148 Safari/604.1`, false],
  ["an Android web view", "Mozilla/5.0 (Linux; Android 15; Pixel 9; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/140.0.0.0 Mobile Safari/537.36", false],
  ["Firefox", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:140.0) Gecko/20100101 Firefox/140.0", false],
])("%s", (_, ua, is) => expect(isSafari(ua)).toBe(is));

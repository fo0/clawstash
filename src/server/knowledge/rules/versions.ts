/** `1.2.3`, `v1.2.3`, `2026.4.1`, `2026-04b`. Not part of a longer number such as an IP address. */
const VERSION =
  /(?<![\d.])(?:v?\d{1,6}\.\d{1,6}\.\d{1,6}(?!\.?\d)|20\d\d-\d\d[a-z](?![\p{L}\p{N}]))/gu;
/** `23.12.2026` */
const DATE = /^\d{1,2}\.\d{1,2}\.(?:19|20)\d\d$/;

/** The version numbers in a text, as written, in their order. */
export function versionsIn(text: string): string[] {
  return (text.match(VERSION) ?? []).filter((version) => !DATE.test(version));
}

/** True when `a` is the older one of two versions of the same shape. */
export function isLower(a: string, b: string): boolean {
  const left = parse(a);
  const right = parse(b);
  if (!left || !right || left.shape !== right.shape) return false;
  const i = left.parts.findIndex((part, at) => part !== right.parts[at]);
  return i >= 0 && left.parts[i] < right.parts[i];
}

function parse(version: string): { shape: string; parts: number[] } | null {
  const month = /^(20\d\d)-(\d\d)([a-z])$/.exec(version);
  if (month) {
    return { shape: 'month', parts: [+month[1], +month[2], month[3].charCodeAt(0)] };
  }
  const numbers = /^v?(\d{1,6})\.(\d{1,6})\.(\d{1,6})$/.exec(version);
  if (!numbers || DATE.test(version)) return null;
  const parts = numbers.slice(1).map(Number);
  return { shape: /^20\d\d$/.test(numbers[1]) ? 'year' : 'number', parts };
}

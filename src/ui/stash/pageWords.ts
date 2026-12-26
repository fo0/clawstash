import { blocksOf, type Block } from '../diff/blocks';

/** The words that differ inside one paragraph, cell or heading of two finished pages. */

/** Elements that count as one letter: they are the same or they are not. */
const ATOMS = new Set('IMG INPUT VIDEO AUDIO PICTURE BUTTON SELECT TEXTAREA'.split(' '));
/** Stands for one of them in the text; nothing a page prints. */
const ATOM = '\uFFFC';
/** Less in common than this: the old text goes as a whole and the new one comes. */
const COMMON = 0.3;

/** One text node or atom of a leaf, and what the reader cannot see of it. */
interface Bit {
  node: Text | Element;
  at: number;
  text: string;
  code: boolean;
  /** The tags around it. */
  look: string;
  /** The link it stands in. */
  link: Element | null;
}
export interface Flat {
  text: string;
  bits: Bit[];
  tokens: string[];
  /** Where each token starts, and the end. */
  starts: number[];
}

/** A version or an amount is one word: `2.11.7`, `10MB`. */
const TOKEN =
  /\uFFFC|\p{N}+(?:[.,:]\p{N}+)+[\p{L}\p{N}_]*|[\p{L}\p{M}\p{N}_]+|\s+|[^\p{L}\p{M}\p{N}_\s]/gu;
export const tokensOf = (text: string): string[] => text.match(TOKEN) ?? [];
const isBlank = (token: string) => !token.trim();
/** Letters; a picture or a box, here with its tag, is one. */
const size = (tokens: readonly string[]) =>
  tokens.reduce((sum, it) => sum + (isBlank(it) ? 0 : it.startsWith('<') ? 1 : it.length), 0);

export function flatten(leaf: Element): Flat {
  const bits: Bit[] = [];
  let text = '';
  const put = (node: Text | Element, value: string, look: string, link: Element | null) => {
    if (!value) return;
    bits.push({ node, at: text.length, text: value, code: / CODE\b/.test(look), look, link });
    text += value;
  };
  const visit = (parent: Node, look: string, link: Element | null) => {
    for (const node of parent.childNodes) {
      if (node instanceof Text) put(node, node.data, look, link);
      else if (!(node instanceof Element)) continue;
      else if (node.tagName === 'BR') put(node, '\n', look, link);
      else if (ATOMS.has(node.tagName)) put(node, ATOM, look, link);
      else visit(node, `${look} ${node.tagName}`, node.hasAttribute('href') ? node : link);
    }
  };
  visit(leaf, '', null);
  const raw = tokensOf(text);
  const starts = [0];
  for (const token of raw) starts.push(starts[starts.length - 1]! + token.length);
  let bit = 0;
  const tokens = raw.map((token, i) => {
    if (token !== ATOM) return isBlank(token) ? ' ' : token;
    while (bits[bit]!.at < starts[i]!) bit++;
    return (bits[bit]!.node as Element).outerHTML;
  });
  return { text, bits, tokens, starts };
}

/** Changes with nothing but a blank between them are one. */
function join(blocks: readonly Block[], tokens: readonly string[]): Block[] {
  const out: Block[] = [];
  for (const block of blocks) {
    const last = out[out.length - 1];
    if (last && tokens.slice(last.to + last.plus, block.to).every(isBlank)) {
      last.less = block.from + block.less - last.from;
      last.plus = block.to + block.plus - last.to;
    } else out.push({ ...block });
  }
  return out;
}

export interface Tracked {
  /** Something is marked: the reader sees that it changed here. */
  seen: boolean;
  /**
   * Lines, counted from the first of each side, where something changed that
   * no mark shows: a word is bold now, or no link any more.
   */
  dark: { old: Set<number>; now: Set<number> };
  /** One of them held a link that is gone while its words stayed. */
  away: boolean;
}

/** Marks in `now` the words that came and puts those that went in front of them, struck. */
export function track(old: Element, now: Element): Tracked {
  const [a, b] = [flatten(old), flatten(now)];
  const found = blocksOf(a.tokens, b.tokens);
  const same = size(b.tokens) - size(found.flatMap((it) => cut(b.tokens, it.to, it.plus)));
  const apart = same < COMMON * Math.max(size(a.tokens), size(b.tokens));
  const all = [{ from: 0, less: a.tokens.length, to: 0, plus: b.tokens.length }];
  const edits = (apart ? all : join(found, b.tokens)).filter(
    (it) =>
      !cut(a.tokens, it.from, it.less).every(isBlank) ||
      !cut(b.tokens, it.to, it.plus).every(isBlank),
  );
  const { dark, away, turned } = stayedOf(a, b, apart ? all : found, edits);
  // From the end, so that the places before it stay where they are.
  for (const edit of [...edits].reverse()) mark(a, b, edit, now);
  turned.forEach(tellTarget);
  return { seen: edits.length + turned.size > 0, dark, away };
}

const cut = (tokens: readonly string[], from: number, n: number) => tokens.slice(from, from + n);
const lineAt = ({ text }: Flat, at: number) => text.slice(0, at).split('\n').length - 1;
const bitAt = ({ bits }: Flat, at: number): Bit | undefined => {
  let [low, high] = [0, bits.length - 1];
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (bits[mid]!.at <= at) low = mid;
    else high = mid - 1;
  }
  return at < 0 ? undefined : bits[low];
};

/** The words that stayed: which of them look different now, and which links lead elsewhere. */
function stayedOf(a: Flat, b: Flat, found: readonly Block[], edits: readonly Block[]) {
  const dark = { old: new Set<number>(), now: new Set<number>() };
  const marked = new Set<number>();
  for (const { to, plus } of edits) {
    const last = lineAt(b, b.starts[to + plus]!);
    for (let n = lineAt(b, b.starts[to]!); n <= last; n++) marked.add(n);
  }
  /** Links of the new text with the targets their words had. */
  const turned = new Map<Element, Set<string>>();
  let away = false;
  let [from, to] = [0, 0];
  for (const block of [
    ...found,
    { from: a.tokens.length, to: b.tokens.length, less: 0, plus: 0 },
  ]) {
    for (; to < block.to; to++, from++) {
      if (isBlank(b.tokens[to]!)) continue;
      const [x, y] = [bitAt(a, a.starts[from]!)!, bitAt(b, b.starts[to]!)!];
      const [was, is] = [x, y].map((it) => it.link?.getAttribute('href') ?? '');
      if (y.link && was !== is) {
        turned.set(y.link, (turned.get(y.link) ?? new Set()).add(was!));
        continue;
      }
      if (x.look === y.look && was === is) continue;
      const line = lineAt(b, b.starts[to]!);
      if (was !== is) away = true;
      // Beside a marked word the new look of its neighbour is seen.
      else if (marked.has(line)) continue;
      dark.now.add(line);
      dark.old.add(lineAt(a, a.starts[from]!));
    }
    from = block.from + block.less;
    to = block.to + block.plus;
  }
  return { dark, away, turned };
}

/** Behind a link that leads elsewhere now: where it led and where it leads, as text. */
function tellTarget(was: ReadonlySet<string>, link: Element): void {
  const box = document.createElement('small');
  box.className = 'sv-to';
  box.append(' ');
  for (const href of was) {
    if (!href) continue;
    const del = element('del', 'sv-del');
    del.textContent = href;
    box.append(del);
  }
  const ins = element('ins', 'sv-ins');
  ins.textContent = link.getAttribute('href');
  box.append(ins);
  link.after(box);
  // A short cell does not break; with an address in it, it has to.
  link.closest('.in-nb')?.classList.remove('in-nb');
}

function element(tag: 'ins' | 'del', className: string): HTMLElement {
  const el = document.createElement(tag);
  el.className = className;
  return el;
}

function mark(a: Flat, b: Flat, { from, less, to, plus }: Block, leaf: Element): void {
  let [start, end] = [b.starts[to]!, b.starts[to + plus]!];
  while (start < end && isBlank(b.text[start]!)) start++;
  while (start < end && isBlank(b.text[end - 1]!)) end--;
  let [gone, goneEnd] = [a.starts[from]!, a.starts[from + less]!];
  // The blank before what came for them is there already.
  while (end > start && gone < goneEnd && isBlank(a.text[gone]!)) gone++;
  while (end > start && gone < goneEnd && isBlank(a.text[goneEnd - 1]!)) goneEnd--;
  const olds = a.bits.filter((it) => it.at < goneEnd && it.at + it.text.length > gone);
  const words = a.text.slice(gone, goneEnd);

  const place = placeOf(b, start, end > start, olds.length > 0 && olds.every((it) => it.code));
  for (const bit of b.bits) {
    if (bit.at >= end || bit.at + bit.text.length <= start || start === end) continue;
    if (bit.node instanceof Element) {
      if (bit.node.tagName === 'BR') continue;
      // The box of a task stands apart from its text, so it carries the mark itself.
      if (bit.node.tagName === 'INPUT') bit.node.classList.add('sv-ins');
      else {
        const ins = element('ins', 'sv-ins');
        bit.node.replaceWith(ins);
        ins.append(bit.node);
      }
      continue;
    }
    const [x, y] = [Math.max(start - bit.at, 0), Math.min(end - bit.at, bit.text.length)];
    const rest = bit.node.splitText(x);
    if (y - x < rest.data.length) rest.splitText(y - x);
    const ins = element('ins', 'sv-ins');
    rest.replaceWith(ins);
    ins.append(rest);
    // What is left of the node is the part before the mark.
    bit.text = bit.text.slice(0, x);
  }
  if (!words.trim()) return;
  const del = element('del', 'sv-del');
  for (const { node, at, text, code } of olds) {
    if (node instanceof Element) {
      if (node.tagName === 'BR') del.append(' ');
      else if (node.tagName !== 'INPUT') del.append(node.cloneNode(true));
      continue;
    }
    const part = text.slice(Math.max(gone - at, 0), goneEnd - at);
    if (code && !place?.inCode) {
      const box = document.createElement('code');
      box.textContent = part;
      del.append(box);
    } else del.append(part);
  }
  if (!del.hasChildNodes()) return;
  if (!place) return leaf.append(del);
  place.put(del);
}

/** Where the words that went are put: before what came for them, else where they stood. */
function placeOf(b: Flat, at: number, came: boolean, wasCode: boolean) {
  const into = (bit: Bit) => ({
    inCode: bit.code,
    put: (del: Element) => {
      const { node } = bit;
      if (node instanceof Element) {
        (node.parentElement?.classList.contains('sv-ins') ? node.parentElement : node).before(del);
      } else if (at - bit.at >= node.data.length) node.after(del);
      else node.splitText(at - bit.at).before(del);
    },
  });
  const [left, right] = [bitAt(b, at - 1), bitAt(b, at)];
  if (!left && !right) return null;
  const next = right && at < right.at + right.text.length ? right : undefined;
  const beside = (bit: Bit, after: boolean) => {
    const { node } = bit;
    const box = (node instanceof Element ? node : node.parentElement!).closest('code');
    if (!box) return into(bit);
    return { inCode: false, put: (del: Element) => (after ? box.after(del) : box.before(del)) };
  };
  if (came && next) return !wasCode && at === next.at ? beside(next, false) : into(next);
  if (left && left === next) return into(left);
  const fits = [left, next].find((it) => it && it.code === wasCode);
  if (fits) return into(fits);
  // Between two pieces of code: beside them, not inside.
  return left ? beside(left, true) : beside(next!, false);
}

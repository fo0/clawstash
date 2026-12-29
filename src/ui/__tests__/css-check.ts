/**
 * Reads a style sheet of the GUI and says what would reach beyond its own
 * screen. The rules are in `css-rules.test.ts`; this is the reading.
 */

/** Which classes a file may define. A new style sheet gets a line here. */
export const PREFIXES: Record<string, string> = {
  'app/theme.css': 't',
  'app/buttons.css': 't',
  'app/fields.css': 't',
  'app/layers.css': 't',
  'app/changes.css': 't',
  'app/kept.css': 't',
  'app/forced.css': 't',
  'app/app.css': 'ap',
  'shared/bars.css': 'bc',
  'content/content.css': 'in',
  'content/tables.css': 'in',
  'content/kept.css': 'in',
  'map/map.css': 'mp',
  'map/bar.css': 'mp',
  'map/list.css': 'mp',
  'map/sign.css': 'mp',
  'map/hits.css': 'mp',
  'table/table.css': 'tb',
  'table/grid.css': 'tb',
  'stash/stash.css': 'sp',
  'stash/tabs.css': 'sp',
  'stash/page.css': 'sp',
  'stash/band.css': 'sp',
  'stash/edges.css': 'sp',
  'stash/source.css': 'sd',
  'stash/details.css': 'sd',
  'stash/access.css': 'sd',
  'stash/belongs.css': 'sd',
  'stash/versions.css': 'sv',
  'stash/versions-pane.css': 'sv',
  'stash/change-page.css': 'sv',
  'search/search.css': 'sr',
  'search/answers.css': 'sr',
  'search/reader.css': 'sr',
  'edit/edit.css': 'ed',
  'edit/text.css': 'ed',
  'edit/details-form.css': 'ed',
  'edit/kept.css': 'ed',
  'settings/board.css': 'se',
  'settings/parts.css': 'se',
  'settings/settings.css': 'se',
  'settings/pages.css': 'se',
  'settings/charts.css': 'se',
  'settings/areas.css': 'se',
};
/** Words for a state. They have no style alone, only beside a class with a prefix. */
export const STATES = 'on main ghost slim hot lit dim new end big off sure'.split(' ');
/** Used by all screens: another file may adjust them within its own classes. */
const SHARED = ['t', 'in'];
/** Whole pages of tags are styled here and nowhere else. */
const MAY_STYLE_TAGS = ['app/theme.css', 'content/content.css'];

const COLOUR_CALL = /(?:^|[^\w-])((?:rgb|hsl)a?|hwb|lab|lch|oklab|oklch|color)\(/i;
const COLOUR_HEX = /#[0-9a-f]{3,8}\b/i;
const COLOUR_NAMES = new Set(
  (
    'aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown ' +
    'burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan ' +
    'darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid ' +
    'darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet ' +
    'deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ' +
    'ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki ' +
    'lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow ' +
    'lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray ' +
    'lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine ' +
    'mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise ' +
    'mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab ' +
    'orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru ' +
    'pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown ' +
    'seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan ' +
    'teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen'
  ).split(' '),
);

/** Splits at `separator`, but not inside brackets or strings. */
function split(text: string, separator: RegExp): string[] {
  const parts = [''];
  let depth = 0;
  let quote = '';
  for (const char of text) {
    if (quote) quote = char === quote ? '' : quote;
    else if (/["']/.test(char)) quote = char;
    else if (/[([]/.test(char)) depth++;
    else if (/[)\]]/.test(char)) depth--;
    else if (depth === 0 && separator.test(char)) {
      parts.push('');
      continue;
    }
    parts[parts.length - 1] += char;
  }
  return parts.map((part) => part.trim()).filter(Boolean);
}

interface Block {
  /** Selector or at-rule. */
  head: string;
  /** Declarations written directly in it, without those of inner blocks. */
  body: string;
  inner: Block[];
}

export function read(css: string): Block[] {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, ' ');
  const top: Block = { head: '', body: '', inner: [] };
  const open = [top];
  let pending = '';
  let quote = '';
  const flush = () => {
    open.at(-1)!.body += pending;
    pending = '';
  };
  for (const char of text) {
    if (quote) quote = char === quote ? '' : quote;
    else if (/["']/.test(char)) quote = char;
    else if (char === '{') {
      const block = { head: pending.trim(), body: '', inner: [] };
      open.at(-1)!.inner.push(block);
      open.push(block);
      pending = '';
      continue;
    } else if (char === '}') {
      flush();
      open.pop();
      if (open.length === 0) throw new Error('one } too many');
      continue;
    } else if (char === ';') {
      pending += char;
      flush();
      continue;
    }
    pending += char;
  }
  flush();
  if (open.length !== 1) throw new Error('a { is not closed');
  return [...(top.body.trim() ? [{ head: '', body: top.body, inner: [] }] : []), ...top.inner];
}

const classesOf = (selector: string) =>
  [...selector.replace(/(["']).*?\1/g, '').matchAll(/\.(-?[_a-z][\w-]*)/gi)].map((it) => it[1]!);
const prefixed = (name: string, prefix: string) => name === prefix || name.startsWith(`${prefix}-`);

/** `.a.on:is(.b, .c)` as `.a.on` and `.a.on.b`, `.a.on.c`: what stands beside each class. */
function compounds(complex: string): string[] {
  return split(complex, /[\s>+~]/).flatMap((compound) => {
    const calls = [...compound.matchAll(/:(?:is|not|where|has)\(/g)];
    if (calls.length === 0) return [compound];
    const outer: string[] = [];
    let own = '';
    let from = 0;
    for (const { index, 0: call } of calls) {
      if (index < from) continue;
      let depth = 1;
      let end = index + call.length;
      while (depth > 0 && end < compound.length) {
        if (compound[end] === '(') depth++;
        if (compound[end] === ')') depth--;
        end++;
      }
      own += compound.slice(from, index);
      // Within `:has()` other elements stand, so nothing is beside them.
      const beside = call === ':has(' ? '' : '\0';
      for (const part of split(compound.slice(index + call.length, end - 1), /,/)) {
        const [first = '', ...more] = split(part, /[\s>+~]/).reverse();
        outer.push(beside + first, ...more);
      }
      from = end;
    }
    own += compound.slice(from);
    return [own, ...outer.flatMap((it) => compounds(it.replace('\0', own)))];
  });
}

export function check(file: string, css: string): string[] {
  const prefix = PREFIXES[file];
  if (!prefix) return [`${file}: no prefix given in css-check.ts`];
  const bad: string[] = [];
  const kept = file.endsWith('/kept.css');
  const own = (name: string) => prefixed(name, prefix);

  const checkSelector = (selector: string, inside: string) => {
    for (const complex of split(selector, /,/)) {
      const classes = classesOf(complex);
      const scoped = classes.some(own) || classesOf(inside).some(own);
      if (!scoped && !(MAY_STYLE_TAGS.includes(file) && classes.length === 0)) {
        bad.push(`"${complex}" has no class with ${prefix}-`);
      }
      if (kept) continue;
      for (const compound of compounds(complex)) {
        const beside = classesOf(compound);
        for (const name of beside) {
          if (own(name)) continue;
          if (STATES.includes(name)) {
            const base = [prefix, ...SHARED];
            const has = beside.some((it) => base.some((one) => prefixed(it, one)));
            if (!has && !compound.startsWith('&')) bad.push(`"${complex}": .${name} stands alone`);
          } else if (!SHARED.some((one) => prefixed(name, one))) {
            bad.push(`"${complex}": .${name} is neither ${prefix}- nor a state word`);
          }
        }
      }
    }
  };
  const checkBody = (body: string) => {
    for (const declaration of split(body, /;/)) {
      const [name = '', ...rest] = declaration.split(':');
      const value = rest.join(':').replace(/(["']).*?\1|url\([^)]*\)/g, ' ');
      const words = value.match(/(?<![\w-])[a-z]+(?![\w-])/gi) ?? [];
      const literal =
        COLOUR_HEX.exec(value)?.[0] ??
        COLOUR_CALL.exec(value)?.[1] ??
        words.find((word) => COLOUR_NAMES.has(word.toLowerCase()));
      if (literal && file !== 'app/theme.css') {
        bad.push(`"${declaration}": the colour ${literal} belongs into theme.css`);
      }
      const [container] =
        name.trim() === 'container-name'
          ? [value.trim()]
          : name.trim() === 'container'
            ? value.trim().split(/[\s/]/)
            : [];
      if (container && !own(container) && !(container === 'app' && file === 'app/theme.css')) {
        bad.push(`container "${container}" needs the prefix ${prefix}-`);
      }
    }
  };
  const walk = (blocks: Block[], inside: string) => {
    for (const { head, body, inner } of blocks) {
      if (/^@(-\w+-)?keyframes\s/.test(head)) {
        const name = head.split(/\s+/)[1] ?? '';
        if (!own(name)) bad.push(`@keyframes ${name} needs the prefix ${prefix}-`);
        inner.forEach((step) => checkBody(step.body));
        continue;
      }
      if (/^@(media|container|supports|starting-style)\b/.test(head) || head === '@layer base') {
        if (head.startsWith('@layer') && !file.startsWith('app/')) bad.push('@layer is for app/');
      } else if (head.startsWith('@') || (!head && body.includes('@'))) {
        bad.push(`"${head || body.trim()}" is not for a screen`);
      } else if (head) {
        checkSelector(head, inside);
      }
      checkBody(body);
      walk(inner, head.startsWith('@') ? inside : head || inside);
    }
  };
  walk(read(css), '');
  return bad.map((text) => `${file}: ${text}`);
}

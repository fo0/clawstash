import { restrictMarkdownClasses } from './markdown-classes';

/**
 * Test whether an attribute value carries a script-bearing URL scheme.
 *
 * Browsers tolerate leading ASCII whitespace, embedded control chars, mixed
 * case, and HTML-entity-encoded characters in href/src values, so a naive
 * `value.startsWith('javascript:')` check is bypassed by inputs like
 * `JaVaScRiPt:alert(1)` or a tab/newline preceding the scheme.
 *
 * Strip control chars + whitespace and compare lowercased to the danger list.
 */
export function isUnsafeUrl(value: string): boolean {
  // Strip ASCII control chars + whitespace (code points 0x00-0x20 and DEL=0x7F)
  // before scheme detection. Browsers ignore those when resolving URLs, so an
  // attacker could otherwise hide a `javascript:` scheme behind them.
  // eslint-disable-next-line no-control-regex
  const cleaned = value.replace(/[\x00-\x20\x7f]/g, '').toLowerCase();
  // Block all data: URIs, not just data:text/html. data:image/svg+xml can
  // carry embedded scripts that execute in some browser contexts, and no
  // legitimate markdown link or image needs a data: source (user content is
  // stored as file objects, not inline data URIs).
  return (
    cleaned.startsWith('javascript:') ||
    cleaned.startsWith('vbscript:') ||
    cleaned.startsWith('data:')
  );
}

/**
 * Elements a page may hold. Any other tag goes and what is in it stays, as a
 * browser shows a tag it does not know: `Use <name> here` reads the same. A
 * list of what is allowed, so that an element browsers learn tomorrow is not
 * in the hands of a stored text the day after.
 */
const KNOWN = new Set(
  (
    'a abbr acronym address area article aside audio b bdi bdo big blockquote br button canvas ' +
    'caption center cite code col colgroup data datalist dd del details dfn dialog dir div dl dt ' +
    'em fieldset figcaption figure font footer h1 h2 h3 h4 h5 h6 header hgroup hr i img input ins ' +
    'kbd label legend li listing main map mark marquee menu meter nav nobr ol optgroup option ' +
    'output p picture pre progress q rb rp rt rtc ruby s samp search section select small source ' +
    'span strike strong sub summary sup table tbody td tfoot th thead time tr track tt u ul var ' +
    'video wbr'
  ).split(' '),
);

/**
 * Removed with everything in them: they run or load something, or the browser
 * shows nothing of their content. SVG and MathML follow parser rules of their
 * own, the way into mutation XSS; the SMIL elements could rewrite an `href`
 * after it was checked. Markdown never emits any of these.
 */
const GONE =
  'script, style, iframe, object, embed, form, link, base, meta, noscript, noembed, noframes, title, ' +
  'svg, math, animate, animatetransform, animatemotion, set, foreignobject, template';

/**
 * The parser reads what is in these as text up to their end tag, and the first
 * two are written back without escaping. A node that gets in there afterwards
 * comes out as markup, whoever put it there. What they show stays as text.
 */
const AS_TEXT = new Map([
  ['xmp', 'pre'],
  ['plaintext', 'pre'],
  ['textarea', 'code'],
]);

const URL_ATTRS = new Set([
  'href',
  'src',
  'xlink:href',
  'action',
  'formaction',
  'poster',
  'background',
]);

/**
 * Markup as the page will read it, in a document where nothing loads and no
 * script runs. Its `body` is taken before the markup is in: an `<img name="body">`
 * takes the place of `document.body`.
 */
export function readHtml(html: string): HTMLElement {
  const { body } = document.implementation.createHTMLDocument('');
  body.innerHTML = html;
  return body;
}

/**
 * Strip dangerous elements + attributes from arbitrary HTML.
 *
 * The one sanitiser of rendered Markdown (`src/ui/content/markdown.ts`). What
 * it returns holds no comment and no element whose content is read as raw
 * text: all text in it is escaped, so moving its nodes cannot make markup.
 */
export function sanitizeHtml(html: string): string {
  const body = readHtml(html);
  // Not `el.remove()`: a field named "remove" takes the place of that of its form.
  body.querySelectorAll(GONE).forEach((el) => Element.prototype.remove.call(el));
  const comments: Node[] = [];
  const walk = document.createTreeWalker(body, NodeFilter.SHOW_COMMENT);
  while (walk.nextNode()) comments.push(walk.currentNode);
  comments.forEach((it) => it.parentNode!.removeChild(it));

  body.querySelectorAll('*').forEach((el) => {
    const tag = el.tagName.toLowerCase();
    const plain = AS_TEXT.get(tag);
    if (plain) {
      const shown = document.createElement(plain);
      shown.textContent = el.textContent;
      el.replaceWith(shown);
      return;
    }
    if (!KNOWN.has(tag)) {
      while (el.firstChild) el.before(el.firstChild);
      el.remove();
      return;
    }
    for (const attr of [...el.attributes]) {
      const lowerName = attr.name.toLowerCase();
      const isEventHandler = lowerName.startsWith('on');
      // Single-URL attributes: the whole value is one URL, so it can be
      // scheme-checked directly. `poster` (<video>) and `background`
      // (legacy <body>/<table>) are reachable here because neither element is
      // removed above — without them a `data:`/`javascript:` value in either
      // slipped past a check that already covered `src`.
      const isUrlAttr = URL_ATTRS.has(lowerName);
      // `srcset` is a comma-separated candidate list ("a.png 1x, b.png 2x"),
      // so the single-value check above would only ever inspect the first
      // candidate. Check every candidate instead.
      //
      // Each candidate is handed to `isUnsafeUrl` WHOLE rather than split on
      // whitespace to isolate the URL from its width/density descriptor:
      // `isUnsafeUrl` strips control chars and spaces itself, so splitting
      // first would break `jav<TAB>ascript:x 1x` into a harmless-looking
      // `jav` and hide the scheme it is meant to catch. Passing the whole
      // candidate cannot produce a false positive — a descriptor only ever
      // trails the URL, so it can never turn a safe scheme into a listed one.
      const isUnsafeSrcset =
        lowerName === 'srcset' && attr.value.split(',').some((c) => isUnsafeUrl(c));
      // Drop `ping` unconditionally rather than scheme-checking it. Its value
      // is a *safe* scheme by design (`https://attacker.example`), so
      // `isUnsafeUrl` would never fire — yet the attribute exists solely to
      // fire an outbound POST beacon when a user clicks the link, handing a
      // third party the click, the referring stash URL and the reader's IP.
      // Markdown never needs it, so this is the same call as `style` below.
      const isPingAttr = lowerName === 'ping';
      // Drop inline style entirely. Modern browsers no longer execute
      // `javascript:` inside CSS url(), but `style` is still a vector for UI
      // redress / data exfil via background-image, and historically for IE
      // `expression()`. Markdown never needs inline styles, so stripping
      // is the safe default.
      const isStyleAttr = lowerName === 'style';
      // Drop `name` on <img>. `Document` is a `[LegacyOverrideBuiltIns]`
      // interface: `document[name]` resolves to a named <img> BEFORE the
      // built-in member, so `<img name="createElement">` in a stored
      // file replaces `document.createElement` for as long as the node
      // is mounted (DOM clobbering). React calls exactly that for every element
      // it creates, so the next render throws and the page goes blank for
      // every reader. Of the elements the document exposes by name, <embed>, <form>, <iframe> and
      // <object> are already removed above; <img> is the one that survives.
      // Its `id` is exposed only together with a non-empty `name`, so dropping
      // `name` covers both. Nothing navigates to or styles an <img> by `name`;
      // `<a name>` (the legacy fragment target) is not a document named
      // property and is left alone.
      const isClobberingName = lowerName === 'name' && tag === 'img';
      if (
        isEventHandler ||
        isStyleAttr ||
        isPingAttr ||
        isClobberingName ||
        isUnsafeSrcset ||
        (isUrlAttr && isUnsafeUrl(attr.value))
      ) {
        el.removeAttribute(attr.name);
      }
    }
    // Reduce `class` to what the Markdown renderer emits itself. Raw HTML
    // in a stash could otherwise borrow any rule of the app's stylesheet —
    // the same UI-redress reach `style` had. Rules: `markdown-classes.ts`.
    restrictMarkdownClasses(el);
    // Force `rel="noopener noreferrer"` on every anchor carrying a `target`
    // other than `_self`. The link renderer already emits it, but
    // `marked` passes RAW HTML through untouched, so
    // `<a href="…" target="_blank">` written directly into a `.md` file reaches this sanitiser
    // with whatever `rel` it carries — usually none. Such a link hands the
    // opened page a live `window.opener` back into ClawStash, which it can
    // navigate to a spoofed login form (reverse tabnabbing).
    //
    // `Cross-Origin-Opener-Policy: same-origin` in src/middleware.ts already
    // severs that link on browsers that honour COOP, and its comment states
    // the invariant this closes: "Every external link it renders already
    // carries rel=noopener noreferrer". Raw-HTML anchors were the one
    // producer for which that was not true.
    //
    // The net is deliberately wider than `_blank` and named targets: `_top`
    // and `_parent` reuse an existing context and create no opener at all, so
    // `noopener` is inert on them and `noreferrer` only withholds a Referer
    // from a third-party site. Nothing in ClawStash reads either, and a
    // sanitiser that has to enumerate the harmless cases is one exotic target
    // value away from a hole — so the rule is "anything but `_self`".
    //
    // Existing `rel` tokens are preserved (a hand-written `nofollow` survives)
    // and the two tokens are merged into the set, so output for anchors that
    // already carry them is byte-identical. A `rel` value crafted to break out
    // of the attribute cannot: the tokens are re-serialised by the DOM, which
    // escapes `"` — covered by the `preserves existing rel tokens` case.
    if (tag === 'a' && el.hasAttribute('target')) {
      const target = (el.getAttribute('target') || '').trim().toLowerCase();
      if (target !== '' && target !== '_self') {
        const rel = new Set((el.getAttribute('rel') || '').split(/\s+/).filter(Boolean));
        rel.add('noopener');
        rel.add('noreferrer');
        el.setAttribute('rel', [...rel].join(' '));
      }
    }
  });
  return body.innerHTML;
}

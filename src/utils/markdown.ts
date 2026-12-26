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
 * Strip dangerous elements + attributes from arbitrary HTML.
 *
 * The one sanitiser of rendered Markdown (`src/ui/content/markdown.ts`).
 */
export function sanitizeHtml(html: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc
    .querySelectorAll('script,style,iframe,object,embed,form,link,base,meta,noscript')
    .forEach((el) => el.remove());
  // Strip SVG/MathML foreign content + SMIL animation elements. Markdown never
  // legitimately emits these, and they are the vector for mutation-XSS and the
  // SMIL `<animate attributeName=href values="javascript:...">` bypass of the
  // href/on* checks below. Match on lowercased tagName so case-sensitive SVG
  // element names (animateTransform, foreignObject) are caught regardless of case.
  const FOREIGN_ELEMENTS = new Set([
    'svg',
    'math',
    'animate',
    'animatetransform',
    'animatemotion',
    'set',
    'foreignobject',
    'template',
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
  doc.querySelectorAll('*').forEach((el) => {
    if (FOREIGN_ELEMENTS.has(el.tagName.toLowerCase())) {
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
      const isClobberingName = lowerName === 'name' && el.tagName.toLowerCase() === 'img';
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
    if (el.tagName.toLowerCase() === 'a' && el.hasAttribute('target')) {
      const target = (el.getAttribute('target') || '').trim().toLowerCase();
      if (target !== '' && target !== '_self') {
        const rel = new Set((el.getAttribute('rel') || '').split(/\s+/).filter(Boolean));
        rel.add('noopener');
        rel.add('noreferrer');
        el.setAttribute('rel', [...rel].join(' '));
      }
    }
  });
  return doc.body.innerHTML;
}

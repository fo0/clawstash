/**
 * The document an HTML file's preview iframe renders (`srcDoc`).
 *
 * A fragment is wrapped in a full document styled like the app (dark, readable
 * 16px body text). A complete document keeps its own markup and styles; only
 * what a proper document needs and the author left out is added: the doctype
 * (without it the browser renders in quirks mode, where the body does not
 * report its real height), `<meta charset>` and a viewport meta, so the page
 * lays out at the iframe's width instead of a 980px virtual one.
 */

const CHARSET_META = '<meta charset="utf-8">';
const VIEWPORT_META = '<meta name="viewport" content="width=device-width, initial-scale=1">';

const FRAGMENT_STYLE =
  'html{color-scheme:dark}' +
  "body{background:#0d1117;color:#e6edf3;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;font-size:16px;line-height:1.6;padding:16px 20px;margin:0;overflow-wrap:break-word}" +
  'a{color:#58a6ff}img,video,svg,canvas{max-width:100%;height:auto}' +
  'pre{overflow-x:auto}table{border-collapse:collapse}td,th{border:1px solid #2a3140;padding:4px 8px}';

const DOCTYPE_RE = /^\s*<!doctype/i;
const FULL_DOCUMENT_RE = /^\s*(<!doctype|<html[\s>])/i;

export function buildHtmlPreview(content: string): string {
  if (!FULL_DOCUMENT_RE.test(content)) {
    return `<!DOCTYPE html><html><head>${CHARSET_META}${VIEWPORT_META}<style>${FRAGMENT_STYLE}</style></head><body>${content}</body></html>`;
  }

  const missing =
    (/<meta[^>]+charset/i.test(content) ? '' : CHARSET_META) +
    (/<meta[^>]+name\s*=\s*["']?viewport/i.test(content) ? '' : VIEWPORT_META);

  let doc = content;
  if (missing) {
    // Right after `<head>`, else right after `<html …>`; a full document
    // always has one of the two (that is what FULL_DOCUMENT_RE matched, or
    // it starts with a doctype and the parser supplies the rest).
    if (/<head[\s>]/i.test(doc)) {
      doc = doc.replace(/<head(\s[^>]*)?>/i, (m) => m + missing);
    } else if (/<html[\s>]/i.test(doc)) {
      doc = doc.replace(/<html(\s[^>]*)?>/i, (m) => `${m}<head>${missing}</head>`);
    } else {
      doc = doc.replace(/^(\s*<!doctype[^>]*>)/i, (m) => `${m}<head>${missing}</head>`);
    }
  }
  return DOCTYPE_RE.test(doc) ? doc : `<!DOCTYPE html>${doc}`;
}

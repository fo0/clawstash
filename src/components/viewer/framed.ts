/**
 * Asks a framed document itself. An `<img name="body">` in the file takes the
 * place of `document.body`, and any other member the same way; the fields of a
 * form do so with those of the form. So nothing is asked of either directly.
 */
export const partOf = <
  K extends 'body' | 'defaultView' | 'documentElement' | 'head' | 'scrollingElement' | 'URL',
>(
  doc: Document,
  name: K,
): Document[K] => Reflect.get(Document.prototype, name, doc) as Document[K];

export const allIn = <E extends Element = Element>(doc: Document, selector: string) =>
  Document.prototype.querySelectorAll.call(doc, selector) as NodeListOf<E>;

export const parentOf = (node: Node): Element | null =>
  Reflect.get(Node.prototype, 'parentElement', node) as Element | null;

/** Returns what takes the listener away again. */
export function listen(doc: Document, type: string, on: (event: Event) => void, capture = false) {
  EventTarget.prototype.addEventListener.call(doc, type, on, capture);
  return () => EventTarget.prototype.removeEventListener.call(doc, type, on, capture);
}

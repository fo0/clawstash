import { segmentsOf } from '../shared/words';

/** A text with the words of the search set off. Text nodes only: a store may hold anything. */
export function Marked({ text, words }: { text: string; words: string }) {
  return segmentsOf(text, words).map(({ text: part, hit }, i) =>
    hit ? (
      <mark key={i} className="sr-hit">
        {part}
      </mark>
    ) : (
      part
    ),
  );
}

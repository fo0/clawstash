import { useMemo } from 'react';
import { count } from '../shared/count';
import { wordsOf, type Block, type Count, type Piece } from './blocks';

/** +12 −3; nothing where nothing changed. */
export function PlusMinus({ count }: { count: Count | undefined }) {
  if (!count || (!count.plus && !count.less)) return null;
  return (
    <span className="t-pm">
      {count.plus > 0 && <b className="t-plus">+{count.plus}</b>}
      {count.less > 0 && <b className="t-less">−{count.less}</b>}
    </span>
  );
}

/** Lines shown around a change. */
const AROUND = 3;
/** A rewrite of thousands of lines is read in the file, not here. */
const MOST = 2000;

export interface Shown {
  kind: 'add' | 'del' | 'same' | 'gap';
  no?: number;
  text: string;
  words?: readonly Piece[];
}

export interface LinesProps {
  /** Both texts in lines: `linesOf`. */
  before: readonly string[];
  after: readonly string[];
  /** `blocksOf(before, after)`. */
  blocks: readonly Block[];
}

export function linesFor({ before, after, blocks }: LinesProps): Shown[] {
  const out: Shown[] = [];
  let at = 0;
  const same = (from: number, to: number) => {
    for (let i = from; i < to; i++) out.push({ kind: 'same', no: i + 1, text: after[i]! });
  };
  const gap = (n: number) => {
    if (n > 0) out.push({ kind: 'gap', text: `${n} unchanged` });
  };
  blocks.forEach(({ from, less, to, plus }, i) => {
    const start = Math.max(at, to - AROUND);
    gap(start - at);
    same(start, to);
    const pairs = Array.from({ length: Math.min(less, plus, 50) }, (_, k) =>
      wordsOf(before[from + k]!, after[to + k]!),
    );
    for (let k = 0; k < less; k++) {
      out.push({ kind: 'del', no: from + k + 1, text: before[from + k]!, words: pairs[k]?.old });
    }
    for (let k = 0; k < plus; k++) {
      out.push({ kind: 'add', no: to + k + 1, text: after[to + k]!, words: pairs[k]?.now });
    }
    at = to + plus;
    const next = blocks[i + 1]?.to ?? after.length;
    const end = Math.min(next, at + AROUND);
    same(at, end);
    at = end;
  });
  gap(after.length - at);
  return out;
}

const SIGN = { add: '+', del: '−', same: '', gap: '' };
const TONE = { add: 't-dl t-add', del: 't-dl t-del', same: 't-dl', gap: 't-dl t-gap' };

/** What differs between two texts, line by line, with what did not change folded. */
export function Lines({ before, after, blocks }: LinesProps) {
  const lines = useMemo(() => linesFor({ before, after, blocks }), [before, after, blocks]);
  const over = lines.length - MOST;
  return (
    <div className="t-lines t-wrap">
      {lines.slice(0, MOST).map((line, i) => (
        <div key={i} className={TONE[line.kind]}>
          <span className="t-no">{line.no}</span>
          <span className="t-sg">{SIGN[line.kind]}</span>
          <span className="t-tx">
            {line.words?.map((it, k) =>
              it.on ? (
                <span key={k} className="t-w">
                  {it.text}
                </span>
              ) : (
                it.text
              ),
            ) ?? line.text}
          </span>
        </div>
      ))}
      {over > 0 && <div className="t-dl t-gap">{count(over)} more lines</div>}
    </div>
  );
}

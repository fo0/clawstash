import type { AnswerRow } from '../../knowledge-types';
import { Link } from '../app/Link';
import { to } from '../app/useRoute';
import { ago } from '../shared/when';
import { readRow, tipOf } from './answer';
import type { RowProps } from './HitRow';
import './answers.css';

export const answerKey = (i: number) => `answer ${i}`;

interface Props extends Omit<RowProps, 'on' | 'stop'> {
  rows: readonly AnswerRow[];
  words: string;
  at: string;
  now: number;
}

/** What the store itself says: rows of its tables whose name was asked for. */
export function AnswerRows({ rows, words, at, now, onClick }: Props) {
  const name = rows[0]?.cells[0];
  return (
    <div className="sr-answers">
      {rows.map((row, i) => {
        const key = answerKey(i);
        const says = readRow(row, words, i === 0);
        return (
          <Link
            key={key}
            data-key={key}
            to={to.stash(row.id, { file: row.file, line: row.line })}
            hit
            className={`sr-answer ${i === 0 ? 'main' : ''} ${key === at ? 'on' : ''} ${row.ended ? 'off' : ''}`}
            aria-current={key === at || undefined}
            tabIndex={key === at ? 0 : -1}
            title={tipOf(row)}
            onClick={(event) => onClick(event, key)}
          >
            <span className="sr-says">
              {(i === 0 || row.cells[0] !== name) && (
                <b className="sr-thing" dir="auto">
                  {says.name}
                </b>
              )}
              {says.pair && (
                <span className="sr-pair">
                  <s dir="auto">{says.pair.old}</s> <b dir="auto">{says.pair.now}</b>
                </span>
              )}
              {says.cells.map(({ text, label, look }, n) => (
                <span key={n} className={`sr-cell ${look === 'where' ? 'sr-code' : ''}`} dir="auto">
                  {label && <small>{label} </small>}
                  {look === 'strong' ? <b>{text}</b> : text}
                </span>
              ))}
            </span>
            <span className="sr-from">
              <span className="t-cut" dir="auto">
                {row.sign || row.name}
                {row.ended && ' · ended'}
              </span>
              <time dateTime={row.updated}>{ago(row.updated, now)}</time>
            </span>
          </Link>
        );
      })}
    </div>
  );
}

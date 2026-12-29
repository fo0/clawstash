import { Icon } from '../shared/icons';

interface Props {
  page: number;
  count: number;
  onTurn: (by: number) => void;
}

/** Which page of Split it is, and the way to the next. */
export function Pager({ page, count, onTurn }: Props) {
  return (
    <span className="sp-pager">
      <button
        type="button"
        className="t-ib"
        aria-label="Previous page"
        title="Previous page (←)"
        disabled={page === 0}
        onClick={() => onTurn(-1)}
      >
        <Icon name="left" />
      </button>
      <b role="status" aria-label={`Page ${page + 1} of ${count}`}>
        {page + 1} / {count}
      </b>
      <button
        type="button"
        className="t-ib"
        aria-label="Next page"
        title="Next page (→)"
        disabled={page === count - 1}
        onClick={() => onTurn(1)}
      >
        <Icon name="right" />
      </button>
    </span>
  );
}

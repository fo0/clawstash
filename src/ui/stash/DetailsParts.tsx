import type { ReactNode } from 'react';
import { api } from '../../api';
import { useLoad } from '../app/useLoad';
import { copy } from '../shared/copy';
import { Icon } from '../shared/icons';

/** The line of the table for this stash: what only a list says about it. */
export const useRow = (id: string) =>
  useLoad(`stash/${id}/row`, () => api.findStashes({ ids: [id] })).data?.stashes[0];

export function Part({
  title,
  more,
  children,
}: {
  title: string;
  more?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="sd-part" aria-label={title}>
      <header className="sd-head">
        <h2 className="t-h3">{title}</h2>
        {more}
      </header>
      {children}
    </section>
  );
}

export function CopyButton({
  text,
  what,
  icon = 'copy',
}: {
  text: string;
  what: string;
  icon?: 'copy' | 'code';
}) {
  return (
    <button
      type="button"
      className="t-ib"
      aria-label={`Copy ${what}`}
      title={`Copy ${what}`}
      onClick={() => copy(text, what)}
    >
      <Icon name={icon} />
    </button>
  );
}

/** A label, its value and what can be done with it, as one row of a list. */
export function Fact({
  label,
  act,
  children,
}: {
  label: string;
  act?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="sd-fact">
      <dt dir="auto" title={label}>
        {label}
      </dt>
      <dd>{children}</dd>
      {act && <span className="t-icons">{act}</span>}
    </div>
  );
}

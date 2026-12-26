'use client';

import { useEffect, useState } from 'react';
import ErrorBoundary from '../components/ErrorBoundary';
import { chosenUi, type Ui } from '../ui/app/boot';
import { lazily } from '../ui/shared/part';

/**
 * Each side is a chunk of its own, style sheets included: one never loads or
 * styles the other. The server draws neither, so its build holds neither.
 */
const sides =
  typeof window === 'undefined'
    ? null
    : {
        old: lazily(() => import('./OldApp').then((it) => it.default)),
        new: lazily(() => import('./NewApp').then((it) => it.default)),
      };
// Before React stands.
if (sides) sides[chosenUi()].soon();

/**
 * Old or new GUI: `?ui=new` / `?ui=old`, remembered for this browser tab. The
 * old one is the default until the new one has every function.
 */
export default function Gate() {
  const [ui, setUi] = useState<Ui | null>(null);
  useEffect(() => setUi(chosenUi()), []);
  const Side = ui && sides?.[ui];
  return Side ? (
    <ErrorBoundary>
      <Side />
    </ErrorBoundary>
  ) : null;
}

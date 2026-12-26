'use client';

import { useEffect, useState } from 'react';
import ErrorBoundary from '../components/ErrorBoundary';
import { lazily } from '../ui/shared/part';

/**
 * The GUI is one chunk of its own, style sheets included. The server draws
 * nothing of it, so its build does not hold it.
 */
const App =
  typeof window === 'undefined'
    ? null
    : lazily(() => import('../ui/app/entry').then((it) => it.default));
// Before React stands.
App?.soon();

export default function Gui() {
  // The first drawing is that of the server: empty.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  return mounted && App ? (
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  ) : null;
}

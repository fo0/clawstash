'use client';

import dynamic from 'next/dynamic';
import { useEffect, useState } from 'react';
import { chosenUi, type Ui } from '../ui/app/boot';

// Each side is a chunk of its own, style sheets included: one never loads or
// styles the other.
const Old = dynamic(() => import('./OldApp'), { ssr: false });
const New = dynamic(() => import('../ui/app/App'), { ssr: false });

/**
 * Old or new GUI: `?ui=new` / `?ui=old`, remembered for this browser tab. The
 * old one is the default until the new one has every function.
 */
export default function Gate() {
  const [ui, setUi] = useState<Ui | null>(null);
  useEffect(() => setUi(chosenUi()), []);
  if (!ui) return null;
  return ui === 'new' ? <New /> : <Old />;
}

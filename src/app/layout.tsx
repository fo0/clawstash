import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { fontClasses } from '../fonts/fonts';
import { bootScript } from '../ui/app/boot';

// Do NOT set `maximumScale` or `userScalable: false` — disabling pinch-zoom
// fails WCAG 1.4.4 (Resize text) and harms low-vision users on mobile. The
// layout is responsive, so the previous "lock" was cosmetic.
export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
};

/** The mark of the top bar (`ui/app/Logo.tsx`); a tab is light or dark like the system. */
const icon = `data:image/svg+xml,${encodeURIComponent(
  "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'>" +
    '<style>g{color:#181715}@media(prefers-color-scheme:dark){g{color:#eceae5}}</style>' +
    "<g fill='none' stroke='currentColor' stroke-width='3.2' stroke-linecap='round' stroke-linejoin='round'>" +
    "<path d='M16 2v5M11 9.5h10'/>" +
    "<path d='M11 9.5C6.8 12 5 16 6 20.5l4.4 6.8M21 9.5c4.2 2.5 6 6.5 5 11l-4.4 6.8'/>" +
    "<rect x='11.8' y='16.4' width='8.4' height='8.4' rx='1.6' fill='currentColor' stroke='none'/>" +
    '</g></svg>',
)}`;

export const metadata: Metadata = {
  title: 'ClawStash - AI Stash Storage',
  description: 'AI-optimized code & data vault',
  icons: { icon },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    // The boot script changes class and style of <html> before React starts.
    <html lang="en" className={fontClasses} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: bootScript }} />
      </head>
      <body>{children}</body>
    </html>
  );
}

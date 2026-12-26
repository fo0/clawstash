import localFont from 'next/font/local';

/**
 * Schibsted Grotesk (text) and Spline Sans Mono (code), served from our own
 * host, licences beside the files (`OFL-*.txt`).
 *
 * Only `sans` is preloaded, every screen is written in it. `mono` loads with
 * the first code, the extended files when a page holds one of their characters
 * (`unicode-range`).
 * `next/font` reads literals only, so nothing here can be shared.
 */
const sans = localFont({
  src: './schibsted-grotesk-latin-wght-normal.woff2',
  weight: '400 900',
  variable: '--f-sans',
  display: 'swap',
  preload: true,
  adjustFontFallback: false,
});
const sansExt = localFont({
  src: './schibsted-grotesk-latin-ext-wght-normal.woff2',
  weight: '400 900',
  variable: '--f-sans-ext',
  display: 'swap',
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: 'unicode-range', value: 'U+0100-02BA, U+1E00-1E9F, U+2C60-2C7F, U+A720-A7FF' },
  ],
});
const mono = localFont({
  src: './spline-sans-mono-latin-wght-normal.woff2',
  weight: '300 700',
  variable: '--f-mono',
  display: 'swap',
  preload: false,
  adjustFontFallback: false,
});
const monoExt = localFont({
  src: './spline-sans-mono-latin-ext-wght-normal.woff2',
  weight: '300 700',
  variable: '--f-mono-ext',
  display: 'swap',
  preload: false,
  adjustFontFallback: false,
  declarations: [
    { prop: 'unicode-range', value: 'U+0100-02BA, U+1E00-1E9F, U+2C60-2C7F, U+A720-A7FF' },
  ],
});

/** For `<html>`: brings the four `--f-*` variables that `theme.css` uses. */
export const fontClasses = [sans, sansExt, mono, monoExt].map((font) => font.variable).join(' ');

import type { ReactNode } from 'react';

/**
 * The icons of the GUI, drawn in the colour of the text.
 *
 *     <button className="t-ib" aria-label="Copy" title="Copy"><Icon name="copy" /></button>
 *
 * An icon is never read out: the button around it has the name.
 */
const STAR = 'M12 2.6l2.9 5.9 6.5.9-4.7 4.6 1.1 6.5L12 17.4l-5.8 3.1 1.1-6.5L2.6 9.4l6.5-.9z';

const PATHS = {
  search: ['m20 20-4-4'],
  plus: ['M12 5v14M5 12h14'],
  minus: ['M5 12h14'],
  x: ['M18 6 6 18M6 6l12 12'],
  check: ['m5 12.5 4.5 4.5L19 7.5'],
  down: ['m6 9 6 6 6-6'],
  up: ['m18 15-6-6-6 6'],
  left: ['m15 18-6-6 6-6'],
  right: ['m9 18 6-6-6-6'],
  back: ['M19 12H5M11 18l-6-6 6-6'],
  pen: ['M4 20h4L19 9l-4-4L4 16v4z'],
  bin: ['M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3'],
  clip: [
    'M20 11.5 12 19.5a5 5 0 0 1-7-7l8.5-8.5a3.3 3.3 0 0 1 4.7 4.7L9.7 17.2a1.6 1.6 0 0 1-2.3-2.3l7.6-7.6',
  ],
  wrap: ['M4 6h16M4 12h13a3 3 0 0 1 0 6h-4M15.5 15.5 13 18l2.5 2.5M4 18h4'],
  numbers: [
    'M10 6h11M10 12h11M10 18h11M4 4.5 5.5 4v5M4 9h3M4 14.5c1-1 3-.5 3 .8C7 17 4 17.5 4 19h3',
  ],
  refresh: ['M20 11a8 8 0 0 0-14.5-3.7L3 10M3 4v6h6M4 13a8 8 0 0 0 14.5 3.7L21 14M21 20v-6h-6'],
  star: [STAR],
  'star-on': [STAR],
  copy: ['M4 16a2 2 0 0 1-1-1.7V5a2 2 0 0 1 2-2h9.3A2 2 0 0 1 16 4'],
  dots: [],
  save: ['M12 4v11M7 10.5l5 5 5-5M5 20h14'],
  max: ['M15 4h5v5M9 20H4v-5M20 4l-6.5 6.5M4 20l6.5-6.5'],
  min: ['M4.5 13.5h6v6M19.5 10.5h-6v-6M13.5 10.5 20.5 3.5M3.5 20.5l7-7'],
  link: [
    'M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7',
  ],
  list: ['M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01'],
  map: [],
  code: ['m8 7-5 5 5 5M16 7l5 5-5 5'],
  clock: ['M12 7v5l3 2'],
  info: ['M12 11v5M12 8h.01'],
  sort: ['M8 5v14M4 15l4 4 4-4M16 19V5M12 9l4-4 4 4'],
} satisfies Record<string, string[]>;

export type IconName = keyof typeof PATHS;

/** Parts that are not paths. */
const MORE: Partial<Record<IconName, ReactNode>> = {
  search: <circle cx="11" cy="11" r="7" />,
  clock: <circle cx="12" cy="12" r="9" />,
  info: <circle cx="12" cy="12" r="9" />,
  copy: <rect width="13" height="13" x="8" y="8" rx="2" />,
  dots: (
    <>
      <circle cx="5" cy="12" r="1" />
      <circle cx="12" cy="12" r="1" />
      <circle cx="19" cy="12" r="1" />
    </>
  ),
  map: (
    <>
      <rect x="3" y="3" width="11" height="9" rx="1" />
      <rect x="17" y="3" width="4" height="9" rx="1" />
      <rect x="3" y="15" width="6" height="6" rx="1" />
      <rect x="12" y="15" width="9" height="6" rx="1" />
    </>
  ),
};

export function Icon({ name, size = 15 }: { name: IconName; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={name === 'star-on' ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth={name === 'check' ? 3.2 : 2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {MORE[name]}
      {PATHS[name].map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}

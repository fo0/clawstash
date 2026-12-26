import { useQuickSearchHint } from '../../hooks/useQuickSearchHint';
import { isMacPlatform } from '../../utils/platform';
import { Dialog } from '../shared/Dialog';

/** Every key of the GUI. A screen that adds one adds it here. */
const KEYS: [string, [string[], string][]][] = [
  [
    'Everywhere',
    [
      [['/', 'QUICK', 'Alt+K'], 'Search'],
      [['n'], 'New stash'],
      [['Esc'], 'Close, or one screen back'],
      [['?'], 'This list'],
    ],
  ],
  [
    'Map, table, hits',
    [
      [['↑', '↓', '←', '→'], 'Move'],
      [['Enter'], 'Open'],
    ],
  ],
  [
    'Stash',
    [
      [['1–5'], 'Page, Source, Changes, Versions, Details'],
      [['e'], 'Edit'],
      [['f'], 'Favorite'],
      [['a'], 'Archive'],
    ],
  ],
  ['Edit', [[['SAVE'], 'Save']]],
];

export function Help({ onClose }: { onClose: () => void }) {
  const quick = useQuickSearchHint();
  const word = (key: string) =>
    key === 'QUICK' ? quick : key === 'SAVE' ? (isMacPlatform() ? '⌘S' : 'Ctrl+S') : key;
  return (
    <Dialog title="Keys" onClose={onClose}>
      {KEYS.map(([where, rows]) => (
        <section key={where}>
          <h3 className="t-quiet">{where}</h3>
          <dl>
            {rows.map(([keys, what]) => (
              <div key={what} className="ap-key">
                <dt>
                  {keys.map((key) => (
                    <kbd key={key} className="t-kbd">
                      {word(key)}
                    </kbd>
                  ))}
                </dt>
                <dd>{what}</dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
    </Dialog>
  );
}

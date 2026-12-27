import { useQuickSearchHint } from '../../hooks/useQuickSearchHint';
import { isMacPlatform } from '../../utils/platform';
import { Dialog } from '../shared/Dialog';

/** Every key of the GUI, by the place where it works. Who adds one adds it here. */
const KEYS: [string, [string[], string][]][] = [
  [
    'Everywhere',
    [
      [['/', 'QUICK', 'Alt+K'], 'Search'],
      [['n'], 'New stash'],
      [['Esc'], 'Close, or go back'],
      [['?'], 'This list'],
    ],
  ],
  [
    'Map',
    [
      [['↑', '↓', '←', '→'], 'Next stash that way'],
      [['Enter'], 'Open'],
      [['+', '-'], 'Shorter, longer time (or the wheel)'],
    ],
  ],
  [
    'Table',
    [
      [['↑', '↓'], 'Row'],
      [['←', '→'], 'Parts of the row'],
      [['PgUp', 'PgDn'], 'One screen of rows'],
      [['Home', 'End'], 'First, last row'],
      [['Space'], 'Select'],
      [['Enter'], 'Open'],
    ],
  ],
  [
    'Search',
    [
      [['↑', '↓'], 'Hit, also from the field'],
      [['PgUp', 'PgDn'], 'Ten hits'],
      [['Home', 'End'], 'First, last hit'],
      [['←', '→'], 'Place in the stash'],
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
  [
    'Page',
    [
      [['PgUp', 'PgDn'], 'A page back, on'],
      [['←', '→'], 'Turn the page in Split and Auto'],
      [['↑', '↓'], 'Scroll'],
      [['Home', 'End'], 'Start, end'],
    ],
  ],
  [
    'Versions',
    [
      [['↑', '↓'], 'Version'],
      [['PgUp', 'PgDn'], 'Ten versions'],
      [['Home', 'End'], 'First, last in the list'],
    ],
  ],
  [
    'Edit',
    [
      [['CTRL+S'], 'Save'],
      [['CTRL+Z'], 'Undo'],
      [['REDO', 'Ctrl+Y'], 'Redo'],
      [['Tab', 'Shift+Tab'], 'Indent, outdent'],
      [['Esc', 'Tab'], 'Leave the text'],
    ],
  ],
  [
    'Menus and charts',
    [
      [['↑', '↓', 'Home', 'End'], 'Item of a menu'],
      [['←', '→', 'Home', 'End'], 'Bar of a chart'],
    ],
  ],
];

export function Help({ onClose }: { onClose: () => void }) {
  const quick = useQuickSearchHint();
  const mac = isMacPlatform();
  const word = (key: string) => {
    if (key === 'QUICK') return quick;
    if (key === 'REDO') return mac ? '⇧⌘Z' : 'Ctrl+Shift+Z';
    return key.replace('CTRL+', mac ? '⌘' : 'Ctrl+');
  };
  return (
    <Dialog title="Keys" className="ap-help" onClose={onClose}>
      <div className="ap-keys">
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
      </div>
    </Dialog>
  );
}

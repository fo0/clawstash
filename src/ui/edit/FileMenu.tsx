import {
  detectLanguageFromFilename,
  getLanguageDisplayName,
  LANGUAGE_NAME_SUGGESTIONS,
} from '../../languages';
import { downloadStashFile, fileDataSize } from '../../utils/binary';
import { formatBytes } from '../../utils/format';
import { copy } from '../settings/copy';
import { MenuItem, MenuLine } from '../shared/Menu';
import type { Row } from './form';
import { flip, lineNumbers, wrapText } from './settings';
import type { Editor } from './useEditor';

const LIST = 'ed-languages';

/** What an empty language field stands for. */
function autoLanguage(filename: string): string {
  const found = detectLanguageFromFilename(filename.trim());
  return found === 'text' ? 'auto' : `auto: ${getLanguageDisplayName(found)}`;
}

interface Props {
  editor: Editor;
  row: Row;
  onRename: () => void;
  /** Asks for other bytes for this file. */
  onReplace: () => void;
}

/** Everything that is done to one file. */
export function FileItems({ editor, row, onRename, onReplace }: Props) {
  const { form, base, setRow, setBinary, move, remove } = editor;
  const wrap = wrapText.use();
  const numbers = lineNumbers.use();
  const at = form.files.indexOf(row);
  const last = form.files.length - 1;
  const binary = row.encoding === 'base64';
  const name = row.filename || 'file';
  const raw =
    base &&
    row.was === row.filename &&
    `/api/stashes/${base.id}/files/${encodeURIComponent(name)}/raw`;
  return (
    <>
      <MenuItem onSelect={onRename}>Rename</MenuItem>
      {!binary && (
        <label className="ed-language">
          Language
          <input
            className="t-in"
            list={LIST}
            value={row.language}
            placeholder={autoLanguage(row.filename)}
            autoCapitalize="off"
            autoComplete="off"
            spellCheck={false}
            onChange={(event) => setRow(row.id, { language: event.target.value })}
          />
          <datalist id={LIST}>
            {LANGUAGE_NAME_SUGGESTIONS.map((it) => (
              <option key={it} value={it} />
            ))}
          </datalist>
        </label>
      )}
      <MenuItem
        on={row.attachment}
        stays
        disabled={binary}
        title={
          binary
            ? 'Binary files are always attachments'
            : 'Offered as a file to take, not shown as text'
        }
        onSelect={() => setRow(row.id, { attachment: !row.attachment })}
      >
        Attachment
      </MenuItem>
      <MenuItem
        on={binary}
        stays
        title={
          binary
            ? 'Turn it back into text, if it is text'
            : 'Store the bytes as they are, not as text'
        }
        onSelect={() => setBinary(row.id)}
      >
        Binary
      </MenuItem>
      <MenuItem title="Another file under the same name" onSelect={onReplace}>
        Replace…
      </MenuItem>
      {last > 0 && (
        <>
          <MenuItem disabled={at === 0} stays onSelect={() => move(row.id, -1)}>
            Move left
          </MenuItem>
          <MenuItem disabled={at === last} stays onSelect={() => move(row.id, 1)}>
            Move right
          </MenuItem>
        </>
      )}
      <MenuLine />
      {!binary && <MenuItem onSelect={() => copy(row.content, name)}>Copy text</MenuItem>}
      {raw && (
        <MenuItem onSelect={() => copy(location.origin + raw, 'raw link')}>Copy raw link</MenuItem>
      )}
      <MenuItem hint={formatBytes(fileDataSize(row))} onSelect={() => downloadStashFile(row)}>
        Download
      </MenuItem>
      <MenuLine />
      <MenuItem on={wrap === 'true'} stays onSelect={() => wrapText.set(flip(wrap))}>
        Wrap long lines
      </MenuItem>
      <MenuItem on={numbers === 'true'} stays onSelect={() => lineNumbers.set(flip(numbers))}>
        Line numbers
      </MenuItem>
      <MenuLine />
      <MenuItem
        disabled={last === 0}
        title={last === 0 ? 'A stash needs at least one file' : undefined}
        onSelect={() => remove(row.id)}
      >
        Delete file
      </MenuItem>
    </>
  );
}

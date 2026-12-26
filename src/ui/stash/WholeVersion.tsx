import { useMemo, useState } from 'react';
import type { StashVersion, StashVersionFile } from '../../types';
import { isBinaryFile } from '../../utils/attachment';
import { downloadStashFile } from '../../utils/binary';
import { versionedFilename } from '../../utils/download';
import { Content } from '../content/Content';
import { kindOf, languageOf } from '../content/kind';
import { copy } from '../shared/copy';
import { Icon } from '../shared/icons';
import { fieldsOf } from './comparison';
import { lineNumbers, wrapLines } from './useStash';

interface Props {
  version: StashVersion;
  /** The stash as it is now: of the fields only those that differ are named. */
  newest: StashVersion;
}

/** All files of one version, to read and to take along. */
export function WholeVersion({ version, newest }: Props) {
  const fields = useMemo(
    () => fieldsOf(newest, version).filter(({ label }) => label !== 'Order'),
    [newest, version],
  );
  const tags = version.tags.join(', ');
  return (
    <div className="sv-whole">
      {fields.map(({ label, now }) => (
        <div key={label} className="sv-field">
          <span>{label}</span>
          <div dir="auto">{(label === 'Tags' ? tags : now) || '–'}</div>
        </div>
      ))}
      {version.files.map((file) => (
        <WholeFile key={file.filename} file={file} version={version} />
      ))}
    </div>
  );
}

const DRAWN = ['markdown', 'html', 'mermaid'];

function WholeFile({ file, version }: { file: StashVersionFile; version: StashVersion }) {
  const { filename: name, content } = file;
  const wrap = wrapLines.use() === 'true';
  const numbers = lineNumbers.use() === 'true';
  const [source, setSource] = useState(false);
  const saved = versionedFilename(name, version.version);
  const text = !isBinaryFile(file);
  const drawn = useMemo(() => DRAWN.includes(kindOf(file, languageOf(file))), [file]);
  return (
    <section className="sv-file" aria-label={name}>
      <header className="sv-file-head">
        <b className="t-cut" dir="auto" title={name}>
          {name}
        </b>
        <span className="t-icons t-end">
          {drawn && (
            <button
              type="button"
              className="t-ib"
              aria-label={`Source of ${name}`}
              aria-pressed={source}
              title={source ? 'Show the page' : 'Show the source'}
              onClick={() => setSource(!source)}
            >
              <Icon name="code" size={15} />
            </button>
          )}
          {text && (
            <button
              type="button"
              className="t-ib"
              aria-label={`Copy ${name}`}
              title="Copy file"
              onClick={() => copy(content, `${name} of v${version.version}`)}
            >
              <Icon name="copy" size={15} />
            </button>
          )}
          <button
            type="button"
            className="t-ib"
            aria-label={`Download ${name}`}
            title={`Download ${saved}`}
            onClick={() => downloadStashFile({ ...file, filename: saved })}
          >
            <Icon name="save" size={15} />
          </button>
        </span>
      </header>
      <Content
        file={file}
        mode={source ? 'source' : 'page'}
        wrap={wrap}
        numbers={numbers}
        idPrefix={`v${version.version}-${name}-`}
      />
    </section>
  );
}

import { describeBinaryChange, diffBinaryFile } from '../../components/version-diff-utils';
import { entriesToMetadata } from '../../components/editor/MetadataEditor';
import { Lines, PlusMinus } from '../diff/Lines';
import { diffFiles, LABELS, type FileDiff } from './diffs';
import { fieldsChanged, type Field, type Form, type Row } from './form';

const versionFile = (row: Row | undefined) => row && { ...row, sort_order: 0 };
const KIND = { new: 'new', gone: 'deleted', changed: '', same: '' };

function FileChange({ diff }: { diff: FileDiff }) {
  const { old, now, was, kind } = diff;
  const binary = old?.encoding === 'base64' || now?.encoding === 'base64';
  const facts = [
    KIND[kind],
    was && `was ${was}`,
    old && now && old.language !== now.language && `language ${now.language || 'auto'}`,
    old &&
      now &&
      old.attachment !== now.attachment &&
      (now.attachment ? 'attachment' : 'shown as text'),
    kind === 'changed' &&
      !binary &&
      old?.content !== now?.content &&
      diff.blocks.length === 0 &&
      'line ends',
  ].filter(Boolean);
  return (
    <section className="ed-change">
      <h2>
        <bdi>{diff.name || 'No name'}</bdi> <PlusMinus count={diff.count} />
        {facts.length > 0 && <small>{facts.join(' · ')}</small>}
      </h2>
      {binary
        ? old?.content !== now?.content && (
            <p className="t-quiet">
              {describeBinaryChange(diffBinaryFile(diff.name, versionFile(old), versionFile(now)))}
            </p>
          )
        : diff.blocks.length > 0 && <Lines {...diff} />}
    </section>
  );
}

/** What a field holds, one by one: of a list only what came and went is shown. */
function partsOf(form: Form, field: Exclude<Field, 'files'>): string[] {
  if (field === 'tags') return form.tags;
  if (field === 'links') return form.links.map((it) => `${it.as.replace('_', ' ')} ${it.name}`);
  if (field === 'metadata') {
    return Object.entries(entriesToMetadata(form.metadata)).map(
      ([key, value]) => `${key}: ${typeof value === 'string' ? value : JSON.stringify(value)}`,
    );
  }
  return [form[field].trim()];
}

interface Props {
  /** The newer side. */
  form: Form;
  start: Form;
}

/** What differs between two forms of a stash: the fields, then the files line by line. */
export function Changes({ form, start }: Props) {
  const fields = fieldsChanged(form, start).filter((field) => field !== 'files');
  const diffs = diffFiles(form, start).filter((it) => it.kind !== 'same' || it.was);
  const reordered = fieldsChanged(form, start).includes('files') && diffs.length === 0;
  if (fields.length === 0 && diffs.length === 0 && !reordered) {
    return <p className="t-none">Nothing changed</p>;
  }
  return (
    <div className="ed-changes t-scroll" data-scroll="changes">
      {fields.map((field) => {
        const [before, after] = [partsOf(start, field), partsOf(form, field)];
        const mark = field === 'tags' ? ', ' : '\n';
        const old = before.filter((it) => !after.includes(it)).join(mark);
        const now = after.filter((it) => !before.includes(it)).join(mark);
        return (
          <div key={field} className="ed-was">
            <span>{LABELS[field]}</span>
            <div>
              {old && <s dir="auto">{old}</s>}
              {now && <b dir="auto">{now}</b>}
              {!old && !now && 'Another order'}
            </div>
          </div>
        );
      })}
      {reordered && (
        <div className="ed-was">
          <span>Order</span>
          <div>
            <b dir="auto">{form.files.map((row) => row.filename).join(', ')}</b>
          </div>
        </div>
      )}
      {diffs.map((diff) => (
        <FileChange key={diff.id} diff={diff} />
      ))}
    </div>
  );
}

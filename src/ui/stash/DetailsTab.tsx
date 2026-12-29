import { useEffect, useRef, type KeyboardEvent } from 'react';
import type { TagComboboxHandle } from '../../components/editor/TagCombobox';
import { useLayer } from '../app/layers';
import { useApp } from '../app/store';
import { isTextField } from '../app/useKeys';
import { DetailsForm } from '../edit/DetailsForm';
import { makesVersion, type Field } from '../edit/form';
import { Icon } from '../shared/icons';
import { AccessPanel } from './AccessPanel';
import { Facts } from './DetailsFacts';
import { About } from './DetailsRead';
import { InRow } from './frame';
import { useDetailsForm } from './useDetailsForm';
import type { TabProps } from './useStash';
import './details.css';

const WORDS: Record<Field, string> = {
  name: 'Name',
  description: 'Description',
  state: 'How it stands',
  tags: 'Tags',
  metadata: 'Metadata',
  links: 'Links',
  files: 'Files',
};

/** Everything about a stash that is not in its files: to read, and to change in place. */
export function DetailsTab({ stash, context }: TabProps) {
  const phone = useApp().width === 'phone';
  const tags = useRef<TagComboboxHandle>(null);
  const it = useDetailsForm(stash, tags);
  const { form, fields, busy, both, begin, set, cancel, save } = it;
  const editing = !!form;
  useLayer(editing, cancel);

  // The focus goes along into the form and back to its button.
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const was = useRef(editing);
  useEffect(() => {
    if (was.current === editing) return;
    was.current = editing;
    (editing ? box : button).current?.focus();
  }, [editing]);

  if (!form) {
    const edit = (
      <button ref={button} type="button" className="t-btn" onClick={begin}>
        <Icon name="pen" /> Edit details
      </button>
    );
    return (
      <div className="sp-page">
        <div className="sd-details t-scroll" data-scroll="details-read">
          <div className="sd-columns">
            <About stash={stash} />
            <Facts stash={stash} context={context} />
            <AccessPanel id={stash.id} />
          </div>
        </div>
        {phone ? (
          <footer className="sp-foot">
            <span className="t-acts t-end">{edit}</span>
          </footer>
        ) : (
          <InRow>{edit}</InRow>
        )}
      </div>
    );
  }

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 's' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      void save();
    }
    // Esc in a field leaves the field; the next one cancels.
    if (event.key === 'Escape' && !event.defaultPrevented && isTextField(event.target)) {
      box.current?.focus();
    }
  };
  const words = fields.map((field) => WORDS[field]).join(', ');
  const version = makesVersion(fields) ? (it.base ?? stash).version + 1 : 0;
  return (
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- Esc and Ctrl+S of the fields in it
    <div
      ref={box}
      className="sp-page sd-editing"
      role="group"
      aria-label="Edit details"
      tabIndex={-1}
      onKeyDown={onKeyDown}
    >
      {both.length > 0 && (
        <p className="sd-both" role="alert">
          Changed meanwhile: {both.join(', ')}. Save keeps yours.
        </p>
      )}
      <DetailsForm
        editor={{
          form,
          set,
          base: it.base ?? stash,
          setName: (name) => set({ name }),
          name: stash.files[0]?.filename ?? '',
        }}
        tags={tags}
      />
      <footer className="sp-foot">
        <span className="t-acts t-end sd-acts">
          <span className="t-quiet t-cut" role="status">
            {words && `${words} changed`}
          </span>
          <button type="button" className="t-btn" title="Cancel (Esc)" onClick={cancel}>
            Cancel
          </button>
          <button
            type="button"
            className="t-btn main"
            disabled={busy}
            title={version ? 'Ctrl+S' : 'Writes no new version (Ctrl+S)'}
            onClick={() => void save()}
          >
            {busy ? 'Saving…' : version ? `Save v${version}` : 'Save'}
          </button>
        </span>
      </footer>
    </div>
  );
}

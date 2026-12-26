import { useId, type ReactNode, type Ref } from 'react';
import { api } from '../../api';
import MetadataEditor from '../../components/editor/MetadataEditor';
import TagCombobox, { type TagComboboxHandle } from '../../components/editor/TagCombobox';
import { useLoad } from '../app/useLoad';
import { count } from '../shared/count';
import { MAX_DESCRIPTION, MAX_NAME, MAX_STATE } from './form';
import { LinksField } from './LinksField';
import type { Editor } from './useEditor';
import './details-form.css';
import './kept.css';

function Field({
  label,
  id,
  hint,
  children,
}: {
  label: string;
  id?: string;
  hint?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="ed-field">
      <div className="ed-label">
        {id ? <label htmlFor={id}>{label}</label> : <span>{label}</span>}
        {hint && <small>{hint}</small>}
      </div>
      {children}
    </div>
  );
}

/** From here on the count of the description says how much is left. */
const LONG = MAX_DESCRIPTION * 0.9;

interface Props {
  editor: Pick<Editor, 'form' | 'set' | 'base' | 'setName' | 'name'>;
  /** For `commitPending`: a tag that was typed but not confirmed. */
  tags?: Ref<TagComboboxHandle>;
}

/** Everything about the stash that is not in its files. */
export function DetailsForm({ editor, tags }: Props) {
  const { form, set, base, setName, name } = editor;
  const id = useId();
  const known = useLoad('tags', () => api.getTags()).data ?? [];
  const keys = useLoad('metadata-keys', () => api.getMetadataKeys()).data ?? [];
  const { length } = form.description;
  const written = count(length);
  return (
    <div className="ed-details t-scroll" data-scroll="details">
      <div className="ed-form">
        <div>
          <Field label="Name" id={`${id}-name`}>
            <input
              id={`${id}-name`}
              className="t-in"
              dir="auto"
              maxLength={MAX_NAME}
              placeholder={name}
              value={form.name}
              onChange={(event) => setName(event.target.value)}
            />
          </Field>
          <Field
            label="Description"
            id={`${id}-text`}
            hint={
              length > 0 && (
                <span className={length > LONG ? 'ed-warn' : ''}>
                  {length > LONG ? `${written} / ${count(MAX_DESCRIPTION)}` : written}
                </span>
              )
            }
          >
            <textarea
              id={`${id}-text`}
              className="t-in"
              dir="auto"
              rows={5}
              maxLength={MAX_DESCRIPTION}
              value={form.description}
              onChange={(event) => set({ description: event.target.value })}
            />
          </Field>
          <Field label="How it stands" id={`${id}-state`}>
            <input
              id={`${id}-state`}
              className="t-in"
              dir="auto"
              maxLength={MAX_STATE}
              placeholder="One sentence"
              value={form.state}
              onChange={(event) => set({ state: event.target.value })}
            />
          </Field>
          <Field label="Links">
            <LinksField links={form.links} self={base?.id} onChange={(links) => set({ links })} />
          </Field>
        </div>
        <div>
          <div className="ed-field">
            <div className="ed-label" id={`${id}-tags`}>
              Tags
            </div>
            <TagCombobox
              ref={tags}
              tags={form.tags}
              onChange={(next) => set({ tags: next })}
              availableTags={known}
              inputLabelledBy={`${id}-tags`}
            />
          </div>
          <div className="ed-field">
            <div className="ed-label" id={`${id}-meta`}>
              Metadata
            </div>
            <MetadataEditor
              entries={form.metadata}
              onChange={(metadata) => set({ metadata })}
              availableKeys={keys.filter((key) => key !== 'state')}
              labelledBy={`${id}-meta`}
            />
          </div>
        </div>
      </div>
    </div>
  );
}

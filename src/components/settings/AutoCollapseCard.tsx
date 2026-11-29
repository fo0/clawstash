import { useState } from 'react';
import {
  AUTO_COLLAPSE_STEPS,
  getAutoCollapseLines,
  setAutoCollapseLines,
  stepAutoCollapseLines,
} from '../../utils/auto-collapse';

function label(lines: number): string {
  return lines === 0 ? 'Off' : `${lines} lines`;
}

/**
 * Settings → General: the line count above which the viewer opens a file
 * collapsed. Per browser (localStorage), staged like every setting — the
 * stepper edits a draft, Save applies it. Takes effect for the next stash
 * opened.
 */
export default function AutoCollapseCard() {
  const [saved, setSaved] = useState(getAutoCollapseLines);
  const [draft, setDraft] = useState(saved);
  const dirty = draft !== saved;
  const min = AUTO_COLLAPSE_STEPS[0];
  const max = AUTO_COLLAPSE_STEPS[AUTO_COLLAPSE_STEPS.length - 1];

  const save = () => {
    setAutoCollapseLines(draft);
    setSaved(draft);
  };

  return (
    <div className="settings-card">
      <div className="settings-card-header">
        <h3 id="auto-collapse-heading">Auto-collapse Long Files</h3>
      </div>
      <p className="api-hint">Files longer than this open collapsed in the viewer.</p>
      <div className="auto-collapse-row">
        <div className="number-stepper" role="group" aria-labelledby="auto-collapse-heading">
          <button
            type="button"
            className="btn btn-sm btn-ghost number-stepper-btn"
            onClick={() => setDraft((v) => stepAutoCollapseLines(v, -1))}
            disabled={draft <= min}
            aria-label="Fewer lines"
            title="Fewer lines"
          >
            −
          </button>
          <output
            className="number-stepper-value"
            aria-live="polite"
            data-testid="auto-collapse-value"
          >
            {label(draft)}
          </output>
          <button
            type="button"
            className="btn btn-sm btn-ghost number-stepper-btn"
            onClick={() => setDraft((v) => stepAutoCollapseLines(v, 1))}
            disabled={draft >= max}
            aria-label="More lines"
            title="More lines"
          >
            +
          </button>
        </div>
        <div className="auto-collapse-actions">
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={() => setDraft(saved)}
            disabled={!dirty}
          >
            Cancel
          </button>
          <button type="button" className="btn btn-sm btn-primary" onClick={save} disabled={!dirty}>
            Save
          </button>
        </div>
      </div>
    </div>
  );
}

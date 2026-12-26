import { api } from '../../api';
import { saveBlob } from '../../utils/download';
import { formatExportTimestamp } from '../../utils/format';
import { fail } from '../app/toast';
import { job, reason } from './cell';

const exporting = job(async () => {
  try {
    saveBlob(await api.exportData(), `clawstash-export-${formatExportTimestamp()}.zip`);
  } catch (error) {
    fail(`Not exported. ${reason(error)}`, error);
  }
});

export function ExportButton({ children }: { children: string }) {
  const busy = exporting.useBusy();
  return (
    <button
      type="button"
      className="t-btn"
      title="Everything as one ZIP: stashes, files, versions and links"
      aria-disabled={busy}
      onClick={() => void exporting.start()}
    >
      {busy ? 'Exporting' : children}
    </button>
  );
}

import { formatDateTime, formatRelativeTime } from '../../utils/format';

/**
 * "· updated 3d ago" after a file's name in the viewer header, the exact
 * date-time in the tooltip. Renders nothing for a missing or unparseable
 * timestamp — an older server, or a file that never had one.
 */
export default function FileUpdatedAt({ updatedAt }: { updatedAt?: string | null }) {
  if (!updatedAt || Number.isNaN(new Date(updatedAt).getTime())) return null;
  const relative = formatRelativeTime(updatedAt);
  const label = relative === 'Yesterday' ? 'yesterday' : relative;
  const absolute = formatDateTime(updatedAt);
  return (
    <span className="file-updated" title={`File updated ${absolute}`}>
      · updated {label}
    </span>
  );
}

/** What the GUI before #860 kept in the browser and nothing reads any more. */
const OLD_KEYS = [
  'clawstash_layout',
  'clawstash_archived',
  'clawstash_recent_tags',
  'clawstash-api-tab',
  'clawstash-auto-collapse-lines',
  'clawstash-render-preview',
  'clawstash-sidebar-width',
  'clawstash-toc-expanded',
  'clawstash-viewer-tab',
];

export function dropOldKeys(): void {
  try {
    OLD_KEYS.forEach((key) => localStorage.removeItem(key));
  } catch {
    // Storage is off: then there is nothing to take away.
  }
}

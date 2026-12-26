import { setting } from '../app/setting';

export { lineNumbers } from '../stash/useStash';

/** The key of the old editor, which wrote it only when it was switched: until then long lines break. */
export const wrapText = setting('clawstash-editor-wrap-lines', ['true', 'false']);
/** Text and finished page next to each other. */
export const sideBySide = setting('clawstash_side_by_side', ['off', 'on']);
export const flip = (now: string): 'true' | 'false' => (now === 'true' ? 'false' : 'true');

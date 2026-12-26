import { copyToClipboard } from '../../utils/clipboard';
import { fail, over, say } from '../app/toast';

/** Copies and says so: `copy(url, 'endpoint')` shows "Copied endpoint". */
export function copy(text: string, what: string): void {
  void copyToClipboard(text, {
    onCurrentResult: (done) => {
      if (!done) return fail(`The browser refused to copy the ${what}`, 'copy');
      over('copy');
      say(`Copied ${what}`);
    },
  });
}

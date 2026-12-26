import { copyToClipboard } from '../../utils/clipboard';
import { fail, say } from '../app/toast';

/** Copies and says so: `copy(url, 'endpoint')` shows "Copied endpoint". */
export function copy(text: string, what: string): void {
  void copyToClipboard(text, {
    onCurrentResult: (done) => {
      if (done) say(`Copied ${what}`);
      else fail(`The browser refused to copy the ${what}`);
    },
  });
}

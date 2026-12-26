/** A number for people, everywhere the same: 1,174 */
export const count = (n: number) => n.toLocaleString('en-US');
/** "1 stash", "5,000 stashes" */
export const some = (n: number, one: string, many = `${one}s`) =>
  `${count(n)} ${n === 1 ? one : many}`;

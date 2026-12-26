import type { Area } from '../app/route';

/** The words for the areas, on the tile, in the strip and over the open one. */
export const AREA_NAMES: Record<Area, string> = {
  tokens: 'Tokens',
  backup: 'GitHub backup',
  agents: 'Agents',
  storage: 'Storage',
  mcp: 'MCP',
  rest: 'REST',
  general: 'General',
  about: 'About',
};

/** What an opened area gets. */
export interface PageProps {
  /**
   * False while the board or another area is shown: the page stays mounted then,
   * so what was typed or is running in it is still there. Load and poll only
   * while it is true.
   */
  active: boolean;
}

/** 1,174 */
export const count = (n: number) => n.toLocaleString('en-US');
/** "1 stash", "89 stashes" */
export const some = (n: number, one: string, many = `${one}s`) =>
  `${count(n)} ${n === 1 ? one : many}`;

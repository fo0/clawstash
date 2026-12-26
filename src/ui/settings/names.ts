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

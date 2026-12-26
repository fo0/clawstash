import { getHere } from '../app/nav';
import type { StashRoute } from '../app/route';

/**
 * Where a reader is on the tab Page: a line of a file, not a page number, so
 * the place survives another window size, a drawing that loads late and a
 * change of the text. Kept for each stash in this browser tab, so it is there
 * again after Back, a reload and a look at another tab. The address says only
 * where the page was opened.
 */
export interface Place {
  file: string;
  /** 0 = the top of the file. */
  line: number;
}
interface Kept extends Place {
  /** The address the place belongs to: another file or line in it is a new wish. */
  of: string;
  visit: number;
}

const KEY = 'clawstash_places';
const MOST = 30;

const wishOf = ({ file, line }: StashRoute) => `${file}|${line}`;

let places: Map<string, Kept> | null = null;
function all(): Map<string, Kept> {
  if (places) return places;
  try {
    const raw: unknown = JSON.parse(sessionStorage.getItem(KEY) ?? '[]');
    places = new Map(Array.isArray(raw) ? (raw as [string, Kept][]) : []);
  } catch {
    places = new Map();
  }
  return places;
}
function save(): void {
  const list = [...all()].slice(-MOST);
  places = new Map(list);
  try {
    sessionStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    // Storage is off or full: the place lives until the page is loaded again.
  }
}

/** The place kept for this address, unless the reader just came here from somewhere else. */
export function placeOf(route: StashRoute): Place | null {
  const kept = all().get(route.id);
  const { how, visit } = getHere();
  if (!kept || kept.of !== wishOf(route)) return null;
  if (how === 'go' && kept.visit !== visit) return null;
  return { file: kept.file, line: kept.line };
}

export function keepPlace(route: StashRoute, { file, line }: Place): void {
  all().delete(route.id);
  all().set(route.id, { file, line, of: wishOf(route), visit: getHere().visit });
  save();
}

/** Another tab writes another file into the address: the place on the page stays. */
export function carryPlace(from: StashRoute, next: StashRoute): void {
  const place = placeOf(from);
  if (place) keepPlace(next, place);
}

/** The reader asks for the start of what the address names, also when they are in it already. */
export function dropPlace(id: string): void {
  if (all().delete(id)) save();
}

/** For the tests: as after a reload of the page. */
export const forgetPlaces = () => void (places = null);

/** Recent stashes first, whatever belongs to them, then older ones until the map is well filled. */
export const AUTO = 'auto';
/** A number of days back from now, or `auto`. */
export type MapTime = number | typeof AUTO;

/** Where `auto` stands among the days: it holds what changed in the last year, and some more. */
export const AUTO_DAYS = 365;

/**
 * The times the map can look at, from long to short; before the first one comes
 * all of it. One list for server and web GUI: the server carries the cell of a
 * sign from each of them to the next one, the GUI zooms through them. Close
 * enough together that only a few signs change from one to the next.
 */
export const MAP_TIMES: readonly MapTime[] = [
  730,
  AUTO,
  ...[270, 180, 120, 90, 60, 45, 30, 21, 14, 10, 7, 5, 3, 2, 1],
];

export const daysOf = (time: MapTime): number => (time === AUTO ? AUTO_DAYS : time);

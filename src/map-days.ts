/**
 * The times the map can look at, in days from long to short; before the first
 * one comes all of it. One list for server and web GUI: the server carries the
 * cell of a sign from each of them to the next one, the GUI zooms through them.
 * Close enough together that only a few signs change from one to the next.
 */
export const MAP_DAYS = [730, 365, 270, 180, 120, 90, 60, 45, 30, 21, 14, 10, 7, 5, 3, 2, 1];

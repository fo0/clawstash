/**
 * Matches of the search index `f`, each with the ID of its stash in `c.c0`.
 *
 * FTS5 loads the whole row, with the text of every file, for any column that is
 * asked of it: `f.stash_id` of a stash with 10 MB takes 4 ms. Its content table
 * (https://www.sqlite.org/fts5.html#the_data_format) gives up one column alone.
 */
export const FTS_MATCHES = `stashes_fts f CROSS JOIN stashes_fts_content c ON c.id = f.rowid`;

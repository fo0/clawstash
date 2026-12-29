# Web GUI

For people who want a quick look. Light and dark, on a phone too, and it loads nothing from other hosts itself. All pictures show invented example data.

## Map

Up to 20 main stashes with what belongs to them, how they stand and what changed. Zoom through time with the wheel, two fingers or `+` / `-`, from everything to the last day.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/map-dark.webp">
  <img src="images/map-light.webp" width="840" alt="The map: 20 main stashes of an invented plant shop, joined by lines where they belong together. Stashes that changed stand out and show the old value crossed out beside the new one.">
</picture>

## Table

All stashes, to filter, sort and change several at once.

## Search

The answer first, then the hits with the place in the text beside them (`/` or `Ctrl+K`), or all of them on the map.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/search-dark.webp">
  <img src="images/search-light.webp" width="840" alt="The search for “db-1 version”: the answer 17.6 stands on top, the three stashes with their matching lines below it, and the page of the best hit beside them.">
</picture>

## Stash

Its files in a list beside the text, one file at a time or all in two columns, source, changes, versions with restore, details.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/stash-dark.webp">
  <img src="images/stash-light.webp" width="840" alt="The page of a stash: its two files in a list on the left, the finished Markdown page with a table and a Mermaid diagram beside it, and a line below that names the stashes that belong to it.">
</picture>

It draws Markdown, HTML, SVG, Mermaid (also ` ```mermaid ` blocks) and code. HTML files run no scripts, but can offer [copy buttons](html-preview-copy.md).

## Edit

The finished page beside the text. Drafts survive a crash, and what others saved meanwhile can be merged.

## Settings

Tokens, GitHub backup, activity of agents, export and import, MCP and REST access, theme, updates.

## Keys

`?` lists the keys.

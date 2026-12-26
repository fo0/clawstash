import { useMemo, useState } from 'react';
import { api } from '../../api';
import type { SearchPlace, Stash } from '../../types';
import { useLoad } from '../app/useLoad';
import { findPlaces, isSame, type Place, type Spot } from './places';
import { useSettled } from './useSettled';

/** Walking over ten hits asks for the one it ends on. */
const PAUSE_MS = 120;

export interface Reading {
  stash: Stash;
  words: string;
  spot: Spot;
  places: Place[];
}
interface Wanted {
  /** '' for none. */
  id: string;
  words: string;
  /** Those the search named, the best first. */
  known: readonly (SearchPlace | Spot)[];
  /** Where the reader went, else the best place. */
  spot: Spot | null;
}

/**
 * The stash beside the list, at a place. The one before stays until the new one
 * is there: `reading` may be of another stash than the one asked for.
 */
export function useReading({ id, words, known, spot }: Wanted, active: boolean) {
  const asked = useSettled(id, PAUSE_MS);
  const key = active && id && asked ? `stash/${asked}` : null;
  // The same keys as the stash page: opening a hit shows it at once.
  const { data, error, reload } = useLoad(key, () => api.getStash(asked));
  const stash = data?.id === id ? data : undefined;

  const places = useMemo(
    () => (stash ? findPlaces(stash.files, words, spot ? [...known, spot] : known) : undefined),
    [stash, words, known, spot],
  );
  const best = known[0];
  const first = places?.[0];
  const wanted = spot ?? best ?? first;
  const now = useMemo<Spot>(
    () => (wanted ? { file: wanted.file, line: wanted.line } : { file: '', line: 0 }),
    [wanted],
  );
  const reading = useMemo<Reading | undefined>(
    () => stash && places && { stash, words, spot: now, places },
    [stash, words, now, places],
  );
  const [held, setHeld] = useState<Reading>();
  if (reading && reading !== held) setHeld(reading);

  return {
    spot: now,
    /** Undefined until the stash is there. */
    places: reading?.places,
    stash,
    reading: reading ?? held,
    late: !reading,
    error: stash ? undefined : error,
    reload,
  };
}

/** The place `step` further, or the nearest one after a file without any. */
export function nextPlace(places: readonly Place[], spot: Spot, step: 1 | -1): Place | undefined {
  const at = places.findIndex((place) => isSame(place, spot));
  if (at >= 0) return places[at + step];
  return places[step > 0 ? 0 : places.length - 1];
}

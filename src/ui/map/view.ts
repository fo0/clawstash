import { createContext, useContext, type ComponentType, type ReactNode } from 'react';
import type { Route } from '../app/route';
import type { Setting } from '../app/setting';
import type { MapOverview } from './levels';

export interface BarProps {
  /** Missing until the first answer is there. */
  overview?: MapOverview;
  /** The time can be changed. */
  zooms?: boolean;
  /** Reasons that found no place on the map. */
  children?: ReactNode;
}

/**
 * What differs between the map of the store (`MapScreen.tsx`) and the one of a
 * search (`search/HitMap.tsx`). Everything else is the same map.
 */
export interface MapView {
  /** The time it looks at, as one of `SPANS`. */
  time: Setting<string>;
  /** The row above it. */
  Bar: ComponentType<BarProps>;
  /** What stands on it, for the words of an empty time. */
  thing: 'stash' | 'hit';
  /** Where the numbers lead that it only counts. */
  rest: Record<'more' | 'ended' | 'changed', { route: Route; title?: string }>;
  /** Of a search alone: a stash is opened, as a hit of its list is. */
  onOpen?: () => void;
}

export const MapViewContext = createContext<MapView | null>(null);
export const useMapView = (): MapView => useContext(MapViewContext)!;

import { INITIAL_SONG_CATALOG } from './pitchmatchCatalog';
import { EXPANDED_CATALOG_SONGS, EXPANDED_CATALOG_SUMMARY } from './expandedCatalog';
import type { SongMaster } from '../types/pitchmatch';

export const FULL_SONG_CATALOG: SongMaster[] = [
  ...INITIAL_SONG_CATALOG,
  ...EXPANDED_CATALOG_SONGS,
];

export const CATALOG_COUNTS = {
  seedSongs: INITIAL_SONG_CATALOG.length,
  expandedSongs: EXPANDED_CATALOG_SONGS.length,
  totalSongs: FULL_SONG_CATALOG.length,
  expansionSummary: EXPANDED_CATALOG_SUMMARY,
} as const;

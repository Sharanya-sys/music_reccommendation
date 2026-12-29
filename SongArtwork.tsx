import { useState } from 'react';
import { Music } from 'lucide-react';
import { isSafeHttpUrl } from '../engine/dataValidation';
import type { SongMaster } from '../types/pitchmatch';

export const HERO_STUDIO_IMAGE = '/src/assets/images/hero_listening_studio_1797076724562.jpg';

function hashSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

const PALETTES = [
  'from-[#111735] via-indigo-950 to-[#0b0f22]',
  'from-[#141430] via-violet-950 to-[#0b0f22]',
  'from-[#0f172a] via-[#1e2554] to-[#0b1024]',
  'from-[#13162b] via-indigo-900/90 to-[#0d1124]',
  'from-[#171430] via-slate-900 to-indigo-950',
  'from-[#10162d] via-violet-950/90 to-[#0a0e1d]',
];

function songInitials(name: string): string {
  const words = name
    .replace(/\([^)]*\)/g, '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return 'PM';
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return `${words[0][0]}${words[1][0]}`.toUpperCase();
}

export function SongArtwork({
  song,
  size = 'md',
}: {
  song: Pick<SongMaster, 'songName' | 'language' | 'artworkKey' | 'category' | 'imageUrl'>;
  size?: 'sm' | 'md' | 'lg';
}) {
  const [imgError, setImgError] = useState(false);

  const dim =
    size === 'sm'
      ? 'w-11 h-11 rounded-md'
      : size === 'lg'
        ? 'w-36 h-36 sm:w-44 sm:h-44 rounded-lg'
        : 'w-14 h-14 rounded-lg';

  const validImgSrc = song.imageUrl && isSafeHttpUrl(song.imageUrl) ? song.imageUrl : null;

  if (validImgSrc && !imgError) {
    return (
      <div
        className={`${dim} shrink-0 overflow-hidden border border-slate-200 dark:border-[#232d4f] bg-slate-100 dark:bg-[#131a33]`}
      >
        <img
          src={validImgSrc}
          alt={`${song.songName} artwork`}
          referrerPolicy="no-referrer"
          onError={() => setImgError(true)}
          className="w-full h-full object-cover"
        />
      </div>
    );
  }

  const seed = hashSeed(`${song.songName}-${song.language}-${song.category}`);
  const gradient = PALETTES[seed % PALETTES.length];
  const rings = 2 + (seed % 3);
  const initials = songInitials(song.songName);

  return (
    <div
      className={`${dim} shrink-0 relative overflow-hidden bg-gradient-to-br ${gradient} flex flex-col items-center justify-center border border-slate-200 dark:border-[#232d4f]`}
      aria-label={`${song.songName} placeholder sleeve`}
      title={validImgSrc ? 'Image failed to load — showing placeholder sleeve' : 'No song-specific artwork recorded yet'}
    >
      <svg viewBox="0 0 64 64" className="absolute inset-0 w-full h-full opacity-20" aria-hidden="true">
        {Array.from({ length: rings }).map((_, i) => (
          <circle
            key={i}
            cx="32"
            cy="32"
            r={12 + i * 9}
            fill="none"
            stroke="#c7d2fe"
            strokeWidth="1"
          />
        ))}
      </svg>
      {size === 'lg' ? (
        <div className="relative z-10 text-center px-2">
          <Music className="w-7 h-7 text-indigo-200/85 mx-auto" />
          <p className="mt-1.5 text-sm font-semibold tracking-wider text-white/95">{initials}</p>
          <p className="text-xs text-indigo-200/80 truncate max-w-[130px]">{song.language}</p>
        </div>
      ) : (
        <span className="relative z-10 text-xs font-semibold tracking-wide text-indigo-100/95">
          {initials}
        </span>
      )}
    </div>
  );
}

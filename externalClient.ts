/**
 * Resilient external API client for PitchMatch metadata providers.
 *
 * Active providers implemented in this release:
 *   - MusicBrainz WS/2 (musicbrainz.org)
 *   - Apple iTunes Search API (itunes.apple.com)
 *   - Cover Art Archive (coverartarchive.org / archive.org)
 *   - Supporting: Wikidata API, LRCLIB, YouTube oEmbed
 *
 * Extensibility note:
 *   Additional providers (for example future licensed/regional sources) can be
 *   registered via `registerExternalProvider` without changing route callers.
 *   No unofficial JioSaavn adapter is registered in this build.
 */

export type CacheStatus = 'hit' | 'miss' | 'bypass';

export interface ProviderPolicy {
  providerId: string;
  label: string;
  minIntervalMs: number;
  defaultTtlMs: number;
  maxRetries: number;
  timeoutMs: number;
  enabled: boolean;
  notes?: string;
}

export interface ExternalProvenance {
  provider: string;
  sourceUrl: string;
  fetchedAt: string;
  verified: boolean;
  cacheStatus: CacheStatus;
}

export interface ExternalCandidateRecord {
  provider: string;
  externalId: string;
  songName: string;
  artist: string;
  albumOrMovie: string | null;
  releaseYear: number | null;
  durationSec: number | null;
  imageUrl: string | null;
  imageSource: string | null;
  tags: string[];
  sourceUrl: string;
  mbid?: string | null;
  provenance: ExternalProvenance;
}

export interface ExternalProviderAdapter {
  id: string;
  label: string;
  enabled: boolean;
  search: (query: { q: string; artist?: string; country?: string }) => Promise<{
    candidates: ExternalCandidateRecord[];
    cacheStatus: CacheStatus;
    error?: string;
  }>;
}

interface CacheEntry {
  status: number;
  headers: Record<string, string>;
  body: string;
  finalUrl: string;
  expiresAt: number;
  storedAt: number;
  providerId: string;
}

export const HOST_POLICIES: Record<string, ProviderPolicy> = {
  'musicbrainz.org': {
    providerId: 'musicbrainz',
    label: 'MusicBrainz WS/2',
    minIntervalMs: 1100, // Respect MusicBrainz 1 req/sec rate limit policy
    defaultTtlMs: 30 * 60 * 1000,
    maxRetries: 2,
    timeoutMs: 10000,
    enabled: true,
    notes: 'Official open music metadata database (strict 1 req/sec spacing).',
  },
  'itunes.apple.com': {
    providerId: 'itunes',
    label: 'Apple iTunes Search API',
    minIntervalMs: 700,
    defaultTtlMs: 60 * 60 * 1000,
    maxRetries: 2,
    timeoutMs: 10000,
    enabled: true,
    notes: 'Official iTunes Store search for track metadata and album artwork.',
  },
  'coverartarchive.org': {
    providerId: 'coverartarchive',
    label: 'Cover Art Archive',
    minIntervalMs: 450,
    defaultTtlMs: 60 * 60 * 1000,
    maxRetries: 2,
    timeoutMs: 8000,
    enabled: true,
    notes: 'Official MusicBrainz Cover Art Archive front cover lookup.',
  },
  'www.wikidata.org': {
    providerId: 'wikidata',
    label: 'Wikidata API',
    minIntervalMs: 350,
    defaultTtlMs: 60 * 60 * 1000,
    maxRetries: 2,
    timeoutMs: 9000,
    enabled: true,
  },
  'lrclib.net': {
    providerId: 'lrclib',
    label: 'LRCLIB',
    minIntervalMs: 350,
    defaultTtlMs: 30 * 60 * 1000,
    maxRetries: 2,
    timeoutMs: 9000,
    enabled: true,
  },
  'www.youtube.com': {
    providerId: 'youtube_oembed',
    label: 'YouTube oEmbed',
    minIntervalMs: 250,
    defaultTtlMs: 6 * 60 * 60 * 1000,
    maxRetries: 2,
    timeoutMs: 8000,
    enabled: true,
  },
  'www.googleapis.com': {
    providerId: 'youtube_data_api',
    label: 'YouTube Data API v3',
    minIntervalMs: 300,
    defaultTtlMs: 30 * 60 * 1000,
    maxRetries: 2,
    timeoutMs: 8000,
    enabled: Boolean(process.env.YOUTUBE_API_KEY?.trim()),
    notes: 'Authorized YouTube Data API v3 search (enabled only when YOUTUBE_API_KEY is configured).',
  },
};

const MAX_CACHE_ENTRIES = 600;
const responseCache = new Map<string, CacheEntry>();
const hostQueues = new Map<string, Promise<void>>();
const hostLastRequestAt = new Map<string, number>();

const stats = {
  cacheHits: 0,
  cacheMisses: 0,
  cacheBypasses: 0,
  cacheEvictions: 0,
  requestsTotal: 0,
  retriesTotal: 0,
  rateLimitWaits: 0,
  errorsTotal: 0,
  byProvider: {} as Record<
    string,
    { requests: number; cacheHits: number; retries: number; errors: number; lastError: string | null }
  >,
};

function ensureProviderStat(providerId: string) {
  if (!stats.byProvider[providerId]) {
    stats.byProvider[providerId] = {
      requests: 0,
      cacheHits: 0,
      retries: 0,
      errors: 0,
      lastError: null,
    };
  }
  return stats.byProvider[providerId];
}

function getPolicyForHost(hostname: string): ProviderPolicy {
  const host = hostname.toLowerCase();
  if (HOST_POLICIES[host]) return HOST_POLICIES[host];
  return {
    providerId: host,
    label: host,
    minIntervalMs: 350,
    defaultTtlMs: 10 * 60 * 1000,
    maxRetries: 2,
    timeoutMs: 8000,
    enabled: true,
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseRetryAfterMs(headerVal: string | null): number | null {
  if (!headerVal) return null;
  const seconds = Number(headerVal);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(seconds * 1000, 15000);
  }
  const dateMs = Date.parse(headerVal);
  if (!Number.isNaN(dateMs)) {
    return Math.min(Math.max(0, dateMs - Date.now()), 15000);
  }
  return null;
}

/**
 * Serializes requests per hostname so concurrent callers never exceed upstream rate limits.
 */
async function scheduleHostSlot(hostname: string, minIntervalMs: number): Promise<void> {
  const key = hostname.toLowerCase();
  const prev = hostQueues.get(key) ?? Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  hostQueues.set(key, prev.then(() => gate));

  await prev;
  const now = Date.now();
  const last = hostLastRequestAt.get(key) ?? 0;
  const waitMs = Math.max(0, last + minIntervalMs - now);
  if (waitMs > 0) {
    stats.rateLimitWaits++;
    await sleep(waitMs);
  }
  hostLastRequestAt.set(key, Date.now());
  release();
}

function pruneCache() {
  const now = Date.now();
  for (const [k, v] of responseCache.entries()) {
    if (v.expiresAt <= now) {
      responseCache.delete(k);
    }
  }
  while (responseCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = responseCache.keys().next().value;
    if (oldestKey === undefined) break;
    responseCache.delete(oldestKey);
    stats.cacheEvictions++;
  }
}

export interface PolicyFetchResult {
  ok: boolean;
  status: number;
  body: string;
  finalUrl: string;
  headers: Record<string, string>;
  cacheStatus: CacheStatus;
  durationMs: number;
  providerId: string;
}

export async function fetchExternalWithPolicy(
  url: string,
  options: {
    method?: 'GET' | 'HEAD';
    headers?: Record<string, string>;
    ttlMs?: number;
    maxRetries?: number;
    timeoutMs?: number;
    bypassCache?: boolean;
    cacheKey?: string;
    redirect?: RequestRedirect;
  } = {}
): Promise<PolicyFetchResult> {
  const startedAt = Date.now();
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:') {
    throw new Error(`Refusing non-HTTPS external request: ${parsed.protocol}`);
  }
  const policy = getPolicyForHost(parsed.hostname);
  const pStat = ensureProviderStat(policy.providerId);
  const method = options.method ?? 'GET';
  const cacheKey = options.cacheKey ?? `${method}:${url}`;
  const ttlMs = options.ttlMs ?? policy.defaultTtlMs;
  const maxRetries = options.maxRetries ?? policy.maxRetries;
  const timeoutMs = options.timeoutMs ?? policy.timeoutMs;

  if (!options.bypassCache && ttlMs > 0) {
    const cached = responseCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      stats.cacheHits++;
      pStat.cacheHits++;
      // Refresh insertion order for LRU behavior
      responseCache.delete(cacheKey);
      responseCache.set(cacheKey, cached);
      return {
        ok: cached.status >= 200 && cached.status < 300,
        status: cached.status,
        body: cached.body,
        finalUrl: cached.finalUrl,
        headers: cached.headers,
        cacheStatus: 'hit',
        durationMs: Date.now() - startedAt,
        providerId: policy.providerId,
      };
    }
    stats.cacheMisses++;
  } else {
    stats.cacheBypasses++;
  }

  stats.requestsTotal++;
  pStat.requests++;

  let lastErr: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    await scheduleHostSlot(parsed.hostname, policy.minIntervalMs);
    try {
      const response = await fetch(url, {
        method,
        redirect: options.redirect ?? 'follow',
        headers: {
          'User-Agent': 'PitchMatch/2.0 (https://pitchmatch.app; contact=admin@pitchmatch.app)',
          ...options.headers,
        },
        signal: AbortSignal.timeout(timeoutMs),
      });

      const retryableStatus =
        response.status === 429 ||
        response.status === 502 ||
        response.status === 503 ||
        response.status === 504;

      if (retryableStatus && attempt < maxRetries) {
        stats.retriesTotal++;
        pStat.retries++;
        const retryAfter = parseRetryAfterMs(response.headers.get('retry-after'));
        const expBackoff = Math.min(8000, 600 * Math.pow(2, attempt)) + Math.floor(Math.random() * 250);
        await sleep(retryAfter ?? expBackoff);
        continue;
      }

      const body = method === 'HEAD' ? '' : await response.text();
      const hdrs: Record<string, string> = {};
      const contentType = response.headers.get('content-type');
      if (contentType) hdrs['content-type'] = contentType;
      const retryAfterHdr = response.headers.get('retry-after');
      if (retryAfterHdr) hdrs['retry-after'] = retryAfterHdr;

      const cacheable =
        !options.bypassCache &&
        ttlMs > 0 &&
        (response.ok || response.status === 404);

      if (cacheable) {
        pruneCache();
        responseCache.set(cacheKey, {
          status: response.status,
          headers: hdrs,
          body,
          finalUrl: response.url || url,
          expiresAt: Date.now() + (response.status === 404 ? Math.min(ttlMs, 5 * 60 * 1000) : ttlMs),
          storedAt: Date.now(),
          providerId: policy.providerId,
        });
      }

      if (!response.ok && response.status !== 404) {
        stats.errorsTotal++;
        pStat.errors++;
        pStat.lastError = `HTTP ${response.status}`;
      }

      return {
        ok: response.ok,
        status: response.status,
        body,
        finalUrl: response.url || url,
        headers: hdrs,
        cacheStatus: options.bypassCache ? 'bypass' : 'miss',
        durationMs: Date.now() - startedAt,
        providerId: policy.providerId,
      };
    } catch (err) {
      lastErr = err;
      if (attempt < maxRetries) {
        stats.retriesTotal++;
        pStat.retries++;
        const expBackoff = Math.min(8000, 500 * Math.pow(2, attempt)) + Math.floor(Math.random() * 250);
        await sleep(expBackoff);
        continue;
      }
    }
  }

  const msg = lastErr instanceof Error ? lastErr.message : 'Upstream request failed.';
  stats.errorsTotal++;
  pStat.errors++;
  pStat.lastError = msg;
  throw new Error(`${policy.label} request failed after ${maxRetries + 1} attempts: ${msg}`);
}

const providerRegistry = new Map<string, ExternalProviderAdapter>();

export function registerExternalProvider(adapter: ExternalProviderAdapter): void {
  providerRegistry.set(adapter.id, adapter);
}

export function getRegisteredProviders(): ExternalProviderAdapter[] {
  return Array.from(providerRegistry.values());
}

export function clearExternalCache(): void {
  responseCache.clear();
}

export function getExternalApiStats() {
  return {
    cacheEntries: responseCache.size,
    maxCacheEntries: MAX_CACHE_ENTRIES,
    cacheHits: stats.cacheHits,
    cacheMisses: stats.cacheMisses,
    cacheBypasses: stats.cacheBypasses,
    cacheEvictions: stats.cacheEvictions,
    requestsTotal: stats.requestsTotal,
    retriesTotal: stats.retriesTotal,
    rateLimitWaits: stats.rateLimitWaits,
    errorsTotal: stats.errorsTotal,
    providers: Object.values(HOST_POLICIES).map((p) => ({
      providerId: p.providerId,
      label: p.label,
      enabled: p.enabled,
      minIntervalMs: p.minIntervalMs,
      defaultTtlMs: p.defaultTtlMs,
      notes: p.notes ?? null,
      metrics: stats.byProvider[p.providerId] ?? {
        requests: 0,
        cacheHits: 0,
        retries: 0,
        errors: 0,
        lastError: null,
      },
    })),
    registeredAdapters: getRegisteredProviders().map((a) => ({
      id: a.id,
      label: a.label,
      enabled: a.enabled,
    })),
    reservedProviderSlots: [
      {
        id: 'jiosaavn',
        label: 'JioSaavn (deferred — unofficial API not enabled in this release)',
        enabled: false,
      },
    ],
  };
}

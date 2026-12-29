# PitchMatch Recommendation Algorithm (`v2.0-weighted-cov`)

Implemented in `src/engine/recommendationEngine.ts`.

## 1. Two-Stage Pipeline

### Stage A: Deduplication & Hard Constraint Filtering
Before scoring, duplicate `songId` records are skipped via a `seenIds` set. A song is then excluded (`excludedByHardConstraints.push(...)`, except `searchText` which simply omits non-matching items) if any of the following hold:
1. **Rejected Record**: `song.verificationStatus === 'rejected'`.
2. **Keyword Filter (`searchText`)**: Query text (case-insensitive) does not appear in `songName`, `alternativeNames`, `artist`, `composer`, `lyricist`, `albumOrMovie`, `language`, `raga`, `tala`, `moodTags`, `themeTags`, or `occasionTags`.
3. **Strict Language**: `query.strictLanguage === true`, `language` is active, and `languageMatches(song.language, query.language) === 'none'` (checks exact match or token match after splitting on `/`, `,`, `&`).
4. **Strict Singer Combination**: `query.strictSingerCombination === true`, `singerCombination` is active, and `song.singerCombination !== query.singerCombination`.
5. **Performance Format**: `query.performanceFormat` (`solo` / `duet` / `group`) has its corresponding suitability flag (`soloSuitability`, `duetSuitability`, `groupSuitability`) explicitly set to `false`.
6. **Practical Requirements**: `query.requireLyrics && !song.lyricsAvailable` or `query.requireKaraoke && !song.karaokeAvailable`.
7. **Explicit Event Incompatibility**: An active `eventId` matches an `eventSuitability` entry (with matching `subEventId` or `subEventId === null` when a sub-event is selected) whose `suitability === 'not_suitable'`.

### Stage B: Multi-Dimensional Weighted Scoring (`DEFAULT_DIMENSION_WEIGHTS`)
Active dimensions are added to `breakdown` **only** when requested by the user (weights sum to `1.00`):

| Dimension | Weight Key | Default Weight | Exact Scoring Rules |
| --- | --- | ---: | --- |
| Event & Sub-Event | `event` | `0.22` | `highly_suitable` = 100, `suitable` = 82, `conditionally_suitable` = 58, `not_suitable` / `unknown` = 0. Multiplied by `subFactor` (`1.0` exact sub-event or no sub-event requested, `0.85` general event fallback) and `verFactor` (`1.0` verified, `0.95` partially_verified, `0.85` unverified/other). Empty `eventSuitability` → `missing`; mapped to other events only → `mismatch` (`score: 5`). |
| Vocal Pitch Compatibility | `pitch` | `0.13` | Evaluated only when `preferredPitchClass !== 'any'` **or** (`usePitchCompatibility === true` and `singerProfile.pitchSource !== 'default'`). Unconfirmed default profiles are ignored. Uses `computeSongSingerCompatibility`: `full_range` (`-6..+6` semitone overlap), `pitch_class_only` (shortest semitone distance on `C..B`), or `unmeasured` (`status: 'missing'`). |
| Language | `language` | `0.11` | Exact match = `100` (`matched`), multi-lingual token match = `75` (`partial`), none = `0` (`mismatch`). |
| Singer Format | `singerCombination` | `0.10` | Exact combo = `100` (`matched`), compatible solo/duet family fallback = `55` (`partial`), mismatch = `10` (`mismatch`), `unknown` = `missing`. |
| Mood | `mood` | `0.08` | Match = `100`, mismatch = `15`, empty `moodTags` = `missing`. |
| Theme | `theme` | `0.06` | Match = `100`, mismatch = `10`, empty `themeTags` = `missing`. |
| Audience | `audience` | `0.06` | Exact/substring match = `100`, `'General Audience'` fallback = `65` (`partial`), mismatch = `10`, empty `audienceTags` = `missing`. |
| Difficulty | `difficulty` | `0.06` | Distance `0` = `100`, distance `1` = `60` (`partial`), distance `≥ 2` = `15` (`mismatch`), `unknown` = `missing`. |
| Musical Classification | `classification` | `0.05` | Average of populated requested checks among `category` (exact), `genre` (substring), `songForm` (substring), and `raga` (substring; missing `raga` is excluded from `checks` and recorded in `missingDimensions`). Each check scores `100` or `0`. |
| Occasion | `occasion` | `0.03` | Match = `100`, mismatch = `15`, empty `occasionTags` = `missing`. |
| Tempo / BPM | `tempo` | `0.03` | Buckets: `< 85` (`slow`), `85–120` (`moderate`), `> 120` (`fast`). Exact = `100`, adjacent = `50` (`partial`), opposite = `10`, `null` = `missing`. |
| Season / Festival | `season` | `0.02` | Match = `100`, mismatch = `15`, empty `seasonTags` = `missing`. |
| Duration | `duration` | `0.02` | Buckets: `≤ 210s` (`short`), `211–330s` (`medium`), `> 330s` (`long`). Exact = `100`, adjacent = `55` (`partial`), opposite = `15`, `null` = `missing`. |
| Tala | `tala` | `0.02` | Match = `100`, mismatch = `10`, blank/`null` = `missing`. |
| Lyrics & Karaoke Availability | `practical` | `0.01` | Emitted as `matched` (`score: 100`) when `requireLyrics || requireKaraoke` is enabled and hard check passes. |

#### "Explore All" Fallback (No Active Filters)
When `breakdown.length === 0`, a single `Catalogue Readiness & Verification` dimension (`weight: 1`) is emitted with:
- `richness = max(0, 100 - computeMissingFields(song).length * 4)`
- `verBonus = verified ? 95 : partially_verified ? 75 : 50`
- `score = round((richness + verBonus) / 2)`

## 2. Missing-Metadata Neutrality, Coverage Damping & Formulas
Let $B_{\text{active}}$ be all emitted dimensions in `breakdown` and $B_{\text{obs}} = \{ d \in B_{\text{active}} \mid d.\text{status} \neq \text{'missing'} \}$:

$$\text{activeWeightSum} = \sum_{d \in B_{\text{active}}} w_d, \qquad \text{observedWeightSum} = \sum_{d \in B_{\text{obs}}} w_d$$

$$\text{dataCoveragePct} = \begin{cases} \text{round}\!\left(100 \cdot \dfrac{\text{observedWeightSum}}{\text{activeWeightSum}}\right) & \text{if } \text{activeWeightSum} > 0 \\ 100 & \text{otherwise} \end{cases}$$

$$\text{rawCompatibility} = \begin{cases} \dfrac{\sum_{d \in B_{\text{obs}}} s_d \cdot w_d}{\text{observedWeightSum}} & \text{if } \text{observedWeightSum} > 0 \\ 0 & \text{otherwise} \end{cases}$$

$$\text{compatibilityScore} = \text{clamp}_{[0, 100]}\!\left(\text{round}(\text{rawCompatibility})\right)$$

$$\text{coverageFactor} = 0.55 + 0.45 \cdot \frac{\text{dataCoveragePct}}{100}$$

$$\text{rankingScore} = \begin{cases} 0 & \text{if } \text{observedWeightSum} = 0 \\ \text{round}_1\!\left(\text{clamp}_{[0, 100]}\!\left(\text{rawCompatibility} \cdot \text{coverageFactor} + \beta_{\text{ver}} + \Delta_{\text{personal}}\right)\right) & \text{otherwise} \end{cases}$$

- **Zero-Coverage Guard**: When zero requested dimensions have observed data (`observedWeightSum === 0`), `rankingScore` is strictly `0` so verification/like bonuses never elevate unmeasured records.
- **Verification Adjustment ($\beta_{\text{ver}}$)**: `verified` = `+3`, `partially_verified` = `0`, `ai_suggested` / `unverified` = `-5`.
- **Personal Adjustment ($\Delta_{\text{personal}}$)**: `+6` if liked, `-8` if disliked (deterministic and bounded within `[-8, +8]`; never modifies canonical song metadata and does not claim ML retraining).
- **Confidence Label**:
  - `High`: `dataCoveragePct >= 75 && song.verificationStatus === 'verified'`
  - `Moderate`: `dataCoveragePct >= 45`
  - `Low`: otherwise
- **Deterministic Sort Tie-Breakers**: `rankingScore DESC` → `compatibilityScore DESC` → `dataCoveragePct DESC` → `songId ASC`.

## 3. User-Facing Filter Options (`extractDynamicFilterOptions`)
- Populates dropdown options strictly from existing catalog values (excluding `'unknown'`).
- Excludes legacy `'group'` from user-facing `singerCombinations` while preserving all 17 existing `'group'` records in the master catalogue.
- Exposes `tempoBuckets` / `durationBuckets` only when at least one record has `tempoBpm` / `durationSec` populated.

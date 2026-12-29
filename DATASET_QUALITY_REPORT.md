# PitchMatch — Dataset Quality & Audit Report

**Measured From:** `src/data/pitchmatchCatalog.ts` (`computeDatasetCompleteness`) and `src/data/enrichmentAudit.ts`  
**Total Seed Records:** **64** (64 unique `songId`s, **0** duplicates)  
**Target Scale Note:** Only 64 real curated seed records are bundled. A 1,000-song synthetic stress test exists strictly inside `tests/validation-and-pitch.test.ts` to benchmark ranking speed and deduplication without fabricating catalogue songs.

## Verification & Completeness Summary
- **Overall Schema Completeness:** **74.9%** (up from 72.8% after verified enrichment)
- **Record Verification Status:** `0` verified · `63` partially_verified · `1` unverified · `0` rejected
- **Field Provenance Origins:** `1` measured · `440` sourced · `0` estimated · `327` unknown
- **Song–Event Associations:** **160 total**, **160 pending human verification** (`0` auto-verified, `0` fabricated reviewers or confidence numbers; untouched during enrichment)

## Actual Enrichment Counts (Live Run, Zero Fabrication)
- **Measured Song Pitch Profiles (`pitchProfile`):** **`0 / 64`** (polyphonic studio mixes are intentionally rejected for solo-vocal YIN/pYIN pitch tracking)
- **Measured Tempo / BPM (`tempoBpm`):** **`1 / 64`** (`hi_gallan_goodiyaan`: `60` BPM, conf=`0.68`, measured from 30s iTunes preview excerpt via `onset-acf-v1.0` — autocorrelation half-time ambiguity noted). Remaining: `26` analyzed with low confidence `< 0.45`, `37` skipped due to no match or iTunes HTTP 403 throttling.
- **Verified Direct YouTube Recording URLs (`youtubeUrl`):** **`5 / 64`** (sourced via Wikidata `P1651` and verified HTTP 200 via YouTube oEmbed). Remaining `59 / 64` honestly `null`.
- **Song-Specific Image URLs (`imageUrl`):** **`29 / 64`** (`27` Apple iTunes Search API `https://is1-ssl.mzstatic.com/.../600x600bb.jpg` + `2` YouTube oEmbed thumbnails from verified Wikidata `P1651` recordings). Remaining `35 / 64` fall back to editorial artwork.
- **Raga:** `14 / 64` populated
- **Tala:** `8 / 64` populated
- **Duration (`durationSec`):** `64 / 64` populated
- **Traditional/Classical `releaseYear`:** Left `null` when iTunes only returned modern digital reissue/album dates (4 candidate dates explicitly rejected after human inspection).

## iTunes Search API Audit Breakdown (64 Songs)
- `27` matched (strict normalized title + artist/album check with Indic transliteration folding)
- `12` rejected (low match score or derivative remix/cover version)
- `11` not found (regional/traditional recordings not indexed on iTunes IN)
- `14` error (Apple iTunes Search API temporary HTTP 403 rate limiting during batch run)

## Language & Legacy Record Preservation
- **Languages:** Kannada (24), Hindi (23), Tulu (4), English (4), Sanskrit (3), Tamil (2), Telugu (1), Malayalam (1), Multi-Lingual (1), Punjabi/Hindi (1).
- **Singer Combinations:** `solo_male` (25), `group` (17 — **preserved in DB/catalogue**, excluded from user-facing Recommendation dropdowns as requested), `solo_female` (12), `duet_mixed` (7), `duet_female` (2), `duet_male` (1).

## Data Quality Safeguards Implemented
- Manually added songs in `CataloguePage` no longer auto-label themselves `verified` before human review (saved as `partially_verified` with source attribution, or `unverified`).
- Batch CSV/JSON imports display a clear warning whenever valid rows exceed the 100-row per-run queue cap.
- `AdminReviewPage` displays live counts for `Pitch Measured`, `Direct YouTube`, `Duplicates`, `"Showing first 25 of N"` truncation notice, and the filterable **External Enrichment Lookup Audit** showing exact missing/failed lookup reasons.

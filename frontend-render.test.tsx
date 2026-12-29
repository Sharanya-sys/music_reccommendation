import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { EVENT_TAXONOMY } from '../src/data/eventTaxonomy.ts';
import { INITIAL_SONG_CATALOG } from '../src/data/pitchmatchCatalog.ts';
import { computeDatasetCompleteness } from '../src/engine/datasetQuality.ts';
import { DEFAULT_RECOMMENDATION_QUERY } from '../src/engine/recommendationEngine.ts';
import { AdminReviewPage } from '../src/pages/AdminReviewPage.tsx';
import { AudioPitchPage } from '../src/pages/AudioPitchPage.tsx';
import { CataloguePage } from '../src/pages/CataloguePage.tsx';
import { DashboardPage } from '../src/pages/DashboardPage.tsx';
import { LyricsIntelligencePage } from '../src/pages/LyricsIntelligencePage.tsx';
import { RecommendationsPage } from '../src/pages/RecommendationsPage.tsx';
import { SongDetailsPage } from '../src/pages/SongDetailsPage.tsx';
import type { SingerVocalProfile } from '../src/types/pitchmatch.ts';

const TEST_PROFILE: SingerVocalProfile = {
  displayName: 'Test Vocalist',
  lowHz: 196,
  highHz: 440,
  preferredSa: 'C4',
  registerComfort: 'mid',
  experienceLevel: 'intermediate',
  preferredPitchClass: 'C',
  pitchSource: 'manual_pitch_class',
  pitchConfirmedAt: '2026-12-24T00:00:00.000Z',
};

const noopAsync = async () => {};

test('Frontend UI: DashboardPage reports honest mapped vs verified event counts and active pitch CTA', () => {
  const completeness = computeDatasetCompleteness(INITIAL_SONG_CATALOG);
  const html = renderToStaticMarkup(
    React.createElement(DashboardPage, {
      songs: INITIAL_SONG_CATALOG,
      events: EVENT_TAXONOMY,
      completeness,
      feedbackList: [],
      singerProfile: TEST_PROFILE,
      backendStatus: {
        online: true,
        geminiConfigured: false,
        recommendationAlgorithm: 'v2.0-weighted-cov',
        pitchAlgorithm: 'pyin-hmm-v2.0',
      },
      firestoreStatus: { online: true, detail: 'Connected' },
      onNavigate: () => {},
      onQuickRecommendEvent: () => {},
    })
  );

  assert.ok(html.includes('mapped songs'));
  assert.equal(html.includes('verified suitable songs'), false, 'Must not mislabel unverified event links as verified');
  assert.ok(html.includes('My Pitch: C'));
  assert.ok(html.includes('pyin-hmm-v2.0'));
});

test('Frontend UI: RecommendationsPage excludes Group, shows Active Singer Pitch banner and Pitch Class C-B selector', () => {
  const html = renderToStaticMarkup(
    React.createElement(RecommendationsPage, {
      songs: INITIAL_SONG_CATALOG,
      events: EVENT_TAXONOMY,
      query: { ...DEFAULT_RECOMMENDATION_QUERY, eventId: 'college-cultural' },
      singerProfile: TEST_PROFILE,
      onChangeQuery: () => {},
      onResetQuery: () => {},
      onResetSingerPitch: noopAsync,
      onOpenSongDetails: () => {},
      onTogglePreference: noopAsync,
      onSubmitFeedback: noopAsync,
      onNavigateToPitch: () => {},
    })
  );

  assert.ok(html.includes('Active Singer Pitch:'));
  assert.ok(html.includes('Preferred Pitch (C–B)'));
  assert.ok(html.includes('More Filters'));
  assert.ok(html.includes('Match my confirmed pitch'));
  assert.equal(html.includes('Range G3–A4'), false, 'Main banner must not expose octave range numbers');
  assert.equal(html.includes('Sa C4'), false, 'Main banner must not expose octave-numbered Sa labels');
  assert.equal(html.includes('<option value="group"'), false, 'Group option must not appear in format or combo selects');
  assert.equal(html.includes('value="cc-group"'), false, 'Group sub-event must not appear in UI dropdown');
  assert.ok(html.includes('Female Duet'));
});

test('Frontend UI: AudioPitchPage separates My Singing Pitch (A & B) from Song Recording Pitch Profile (C)', () => {
  const html = renderToStaticMarkup(
    React.createElement(AudioPitchPage, {
      songs: INITIAL_SONG_CATALOG,
      initialSongId: null,
      singerProfile: TEST_PROFILE,
      analysisHistory: [],
      onUpdateSingerProfile: noopAsync,
      onResetSingerPitch: noopAsync,
      onSaveAnalysis: noopAsync,
      onAttachPitchToSong: noopAsync,
    })
  );

  assert.ok(html.includes('My Singing Pitch (A &amp; B)') || html.includes('My Singing Pitch (A & B)'));
  assert.ok(html.includes('Song Recording Pitch Profile (C)'));
  assert.ok(html.includes('Record My Voice') || html.includes('Record'));
  assert.ok(html.includes('Upload'));
});

test('Frontend UI: AdminReviewPage shows parseErrors, origin breakdown, rejected controls, and honest governance', () => {
  const completeness = computeDatasetCompleteness(INITIAL_SONG_CATALOG);
  const html = renderToStaticMarkup(
    React.createElement(AdminReviewPage, {
      songs: INITIAL_SONG_CATALOG,
      events: EVENT_TAXONOMY,
      completeness,
      candidates: [],
      feedbackList: [],
      correctionHistory: [],
      parseErrors: [
        {
          collection: 'songs',
          docId: 'corrupt_1',
          reason: 'Invalid JSON payload',
        },
      ],
      catalogMeta: { migratedCount: 2, totalDocs: 64, hasMore: false },
      isAdmin: true,
      onReviewCandidate: noopAsync,
      onReviewFeedback: noopAsync,
      onSaveCustomEvent: noopAsync,
      onVerifyEventAssociation: noopAsync,
      onUpdateSongStatus: noopAsync,
    })
  );

  assert.ok(html.includes('Feedback Governance'));
  assert.equal(html.includes('Feedback Learning'), false, 'Stale ML claim must not appear in UI');
  assert.ok(html.includes('corrupt_1'));
  assert.ok(html.includes('Migrated 2 legacy schema record'));
  assert.ok(html.includes('Provenance Breakdown'));
  assert.ok(html.includes('With Tempo:'));
  assert.ok(html.includes('With Duration:'));
  assert.ok(html.includes('Missing Metadata Editor'));
  assert.ok(html.includes('Status Controls'));
  assert.ok(html.includes('Song–Event Association Verification Queue'));
});

test('Frontend UI: SongDetailsPage displays direct YouTube absence honestly, provenance, duration, and preserves Group record', () => {
  const groupSong = INITIAL_SONG_CATALOG.find((s) => s.singerCombination === 'group')!;
  const html = renderToStaticMarkup(
    React.createElement(SongDetailsPage, {
      song: groupSong,
      songs: INITIAL_SONG_CATALOG,
      events: EVENT_TAXONOMY,
      singerProfile: TEST_PROFILE,
      onSelectSong: () => {},
      onBack: () => {},
      onAnalyzeAudioForSong: () => {},
      onOpenLyricsForSong: () => {},
      onSubmitFeedback: noopAsync,
    })
  );

  assert.ok(html.includes('Ensemble Record (Preserved)'));
  assert.ok(html.includes('Evidence:'));
  assert.ok(html.includes('No verified direct recording URL recorded'));
  assert.ok(html.includes('Field Provenance (Origin)'));
  assert.ok(html.includes('Duration'));
});

test('Frontend UI: CataloguePage renders CSV/JSON import-export buttons and preserves existing records', () => {
  const fullHtml = renderToStaticMarkup(
    React.createElement(CataloguePage, {
      songs: INITIAL_SONG_CATALOG,
      isAdmin: false,
      isSignedIn: false,
      onOpenSongDetails: () => {},
      onSaveSong: noopAsync,
      onDeleteSong: noopAsync,
      onSubmitCandidate: noopAsync,
      onBatchSubmitCandidates: noopAsync,
    })
  );

  assert.ok(fullHtml.includes('Export CSV'));
  assert.ok(fullHtml.includes('Export JSON'));
  assert.ok(fullHtml.includes('Import CSV'));
  assert.ok(fullHtml.includes('Import JSON'));
  assert.ok(fullHtml.includes('value="rejected"'));
  assert.ok(fullHtml.includes('Bhagyada Lakshmi Baramma'));

  const subset = INITIAL_SONG_CATALOG.filter(
    (s) => s.singerCombination === 'duet_female' || s.songId === 'sa_vande_mataram_traditional'
  );
  const subsetHtml = renderToStaticMarkup(
    React.createElement(CataloguePage, {
      songs: subset,
      isAdmin: false,
      isSignedIn: false,
      onOpenSongDetails: () => {},
      onSaveSong: noopAsync,
      onDeleteSong: noopAsync,
      onSubmitCandidate: noopAsync,
    })
  );
  assert.ok(subsetHtml.includes('Dola Re Dola'));
  assert.ok(subsetHtml.includes('Pinga'));
  assert.ok(subsetHtml.includes('Vande Mataram'));
});

test('Frontend UI: LyricsIntelligencePage renders cleanly and states GEMINI_API_KEY is optional', () => {
  const html = renderToStaticMarkup(
    React.createElement(LyricsIntelligencePage, {
      songs: INITIAL_SONG_CATALOG,
      initialSongId: null,
      lyricsReviews: [],
      isAdmin: false,
      geminiConfigured: false,
      onSubmitLyricsReview: noopAsync,
      onReviewLyricsEntry: noopAsync,
    })
  );

  assert.ok(html.includes('Lyrics Intelligence'));
  assert.ok(html.includes('GEMINI_API_KEY'));
  assert.ok(html.includes('Live LRCLIB Lyrics Lookup'));
});

test('Frontend UI: unconfirmed default profile displays Not set honestly across Dashboard, Audio & Pitch, and Recommendations', () => {
  const defaultProfile: SingerVocalProfile = {
    displayName: 'Guest Performer',
    lowHz: 196,
    highHz: 440,
    preferredSa: 'C4',
    registerComfort: 'mid',
    experienceLevel: 'intermediate',
    preferredPitchClass: null,
    pitchSource: 'default',
    pitchConfirmedAt: null,
  };
  const completeness = computeDatasetCompleteness(INITIAL_SONG_CATALOG);

  const dashHtml = renderToStaticMarkup(
    React.createElement(DashboardPage, {
      songs: INITIAL_SONG_CATALOG,
      events: EVENT_TAXONOMY,
      completeness,
      feedbackList: [],
      recentRuns: [
        {
          runId: 'run_1',
          label: 'College Cultural · Kannada',
          eventId: 'college-cultural',
          topSongId: INITIAL_SONG_CATALOG[0].songId,
          topSongName: INITIAL_SONG_CATALOG[0].songName,
          topCompatibility: 88,
          totalMatches: 24,
          createdAt: '2026-12-28T00:00:00.000Z',
        },
      ],
      singerProfile: defaultProfile,
      backendStatus: {
        online: true,
        geminiConfigured: false,
        recommendationAlgorithm: 'v2.0-weighted-cov',
        pitchAlgorithm: 'pyin-hmm-v2.0',
      },
      firestoreStatus: { online: true, detail: 'Connected' },
      onNavigate: () => {},
      onQuickRecommendEvent: () => {},
    })
  );
  assert.ok(dashHtml.includes('Set My Singing Pitch'));
  assert.ok(dashHtml.includes('Recent Recommendations'));
  assert.ok(dashHtml.includes('College Cultural · Kannada'));

  const audioHtml = renderToStaticMarkup(
    React.createElement(AudioPitchPage, {
      songs: INITIAL_SONG_CATALOG,
      initialSongId: null,
      singerProfile: defaultProfile,
      analysisHistory: [],
      onUpdateSingerProfile: noopAsync,
      onResetSingerPitch: noopAsync,
      onSaveAnalysis: noopAsync,
      onAttachPitchToSong: noopAsync,
    })
  );
  assert.ok(audioHtml.includes('Not set'));
  assert.equal(audioHtml.includes('>C<span class="ml-2'), false);

  const recHtml = renderToStaticMarkup(
    React.createElement(RecommendationsPage, {
      songs: INITIAL_SONG_CATALOG,
      events: EVENT_TAXONOMY,
      query: { ...DEFAULT_RECOMMENDATION_QUERY },
      singerProfile: defaultProfile,
      onChangeQuery: () => {},
      onResetQuery: () => {},
      onResetSingerPitch: noopAsync,
      onOpenSongDetails: () => {},
      onTogglePreference: noopAsync,
      onSubmitFeedback: noopAsync,
      onNavigateToPitch: () => {},
    })
  );
  assert.ok(recHtml.includes('Not set yet (no pitch filter applied'));
});

test('Frontend UI: AdminReviewPage shows Pitch Measured, Direct YouTube, Duplicates, and truncation notice', () => {
  const completeness = computeDatasetCompleteness(INITIAL_SONG_CATALOG);
  const html = renderToStaticMarkup(
    React.createElement(AdminReviewPage, {
      songs: INITIAL_SONG_CATALOG,
      events: EVENT_TAXONOMY,
      completeness,
      candidates: [],
      feedbackList: [],
      correctionHistory: [],
      isAdmin: true,
      onReviewCandidate: noopAsync,
      onReviewFeedback: noopAsync,
      onSaveCustomEvent: noopAsync,
      onVerifyEventAssociation: noopAsync,
    })
  );
  assert.ok(html.includes('Pitch Measured:'));
  assert.ok(html.includes('Direct YouTube:'));
  assert.ok(html.includes('Duplicates:'));
  assert.ok(html.includes('Showing 1–25 of'));
  assert.ok(html.includes('Duplicate Management'));
  assert.ok(html.includes('Missing Metadata Editor'));
  assert.ok(html.includes('External Enrichment Lookup Audit'));
  assert.ok(html.includes('Verified Artwork'));
  assert.ok(html.includes('Song Pitch Profile Review Queue'));
  assert.ok(html.includes('Measured: 0/64'));
  assert.ok(html.includes('Unknown: 64'));
});


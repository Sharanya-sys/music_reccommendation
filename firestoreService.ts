import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  startAfter,
  updateDoc,
  where,
  type DocumentData,
  type Query,
  type QueryDocumentSnapshot,
  type QuerySnapshot,
} from 'firebase/firestore';
import {
  ADMIN_BOOTSTRAP_EMAIL,
  auth,
  db,
  handleFirestoreError,
  OperationType,
} from '../firebase';
import {
  parseStoredCandidateRecord,
  parseStoredSongRecord,
  serializeSongForStorage,
} from '../engine/dataValidation';
import type {
  CatalogLoadResult,
  CorrectionHistoryEntry,
  EventCategory,
  FeedbackRecord,
  LyricsReviewRecord,
  ParseIssue,
  PitchAnalysisResult,
  SingerVocalProfile,
  SongCandidateRecord,
  SongMaster,
} from '../types/pitchmatch';

export interface StoredUserProfile extends SingerVocalProfile {
  uid: string;
  role: 'performer' | 'admin';
  preferredLanguages: string[];
  likedSongIds: string[];
  dislikedSongIds: string[];
}

export function sanitizeId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
  return cleaned || `id_${Date.now().toString(36)}`;
}

export function isCurrentUserAdmin(): boolean {
  const user = auth.currentUser;
  return Boolean(
    user && user.emailVerified && user.email?.toLowerCase() === ADMIN_BOOTSTRAP_EMAIL.toLowerCase()
  );
}

export async function ensureUserProfile(
  uid: string,
  displayName: string
): Promise<StoredUserProfile> {
  const path = `users/${uid}`;
  try {
    const ref = doc(db, 'users', uid);
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const data = snap.data();
      const rawPitchClass =
        typeof data.preferredPitchClass === 'string' &&
        ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'].includes(
          data.preferredPitchClass
        )
          ? (data.preferredPitchClass as StoredUserProfile['preferredPitchClass'])
          : null;
      const validSources = [
        'microphone',
        'uploaded_audio',
        'manual_pitch_class',
        'manual_range',
        'default',
      ] as const;
      const rawPitchSource = validSources.includes(data.pitchSource)
        ? (data.pitchSource as StoredUserProfile['pitchSource'])
        : rawPitchClass
          ? 'manual_pitch_class'
          : 'default';
      return {
        uid: data.uid,
        displayName: data.displayName,
        role: data.role === 'admin' ? 'admin' : 'performer',
        lowHz: Number(data.lowHz ?? 0),
        highHz: Number(data.highHz ?? 0),
        preferredSa: String(data.preferredSa ?? 'C4'),
        preferredPitchClass: rawPitchClass,
        pitchSource: rawPitchSource,
        pitchConfirmedAt:
          typeof data.pitchConfirmedAt === 'string' ? data.pitchConfirmedAt : null,
        registerComfort: data.registerComfort ?? 'unspecified',
        experienceLevel: data.experienceLevel ?? 'unspecified',
        preferredLanguages: Array.isArray(data.preferredLanguages) ? data.preferredLanguages : [],
        likedSongIds: Array.isArray(data.likedSongIds) ? data.likedSongIds : [],
        dislikedSongIds: Array.isArray(data.dislikedSongIds) ? data.dislikedSongIds : [],
      };
    }

    const initial: StoredUserProfile = {
      uid,
      displayName: (displayName || 'Performer').slice(0, 100),
      role: isCurrentUserAdmin() ? 'admin' : 'performer',
      lowHz: 196.0,
      highHz: 440.0,
      preferredSa: 'C4',
      preferredPitchClass: null,
      pitchSource: 'default',
      pitchConfirmedAt: null,
      registerComfort: 'mid',
      experienceLevel: 'intermediate',
      preferredLanguages: ['Kannada', 'Hindi'],
      likedSongIds: [],
      dislikedSongIds: [],
    };

    await setDoc(ref, {
      ...initial,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return initial;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function saveUserProfile(profile: StoredUserProfile): Promise<void> {
  const path = `users/${profile.uid}`;
  try {
    const ref = doc(db, 'users', profile.uid);
    const validPitchClass =
      profile.preferredPitchClass &&
      ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'].includes(
        profile.preferredPitchClass
      )
        ? profile.preferredPitchClass
        : null;
    const validSources = [
      'microphone',
      'uploaded_audio',
      'manual_pitch_class',
      'manual_range',
      'default',
    ] as const;
    const validSource =
      profile.pitchSource && validSources.includes(profile.pitchSource)
        ? profile.pitchSource
        : 'default';
    await updateDoc(ref, {
      displayName: profile.displayName.slice(0, 100),
      role: profile.role,
      lowHz: Math.max(0, Math.min(1200, Number(profile.lowHz))),
      highHz: Math.max(0, Math.min(2000, Number(profile.highHz))),
      preferredSa: profile.preferredSa.slice(0, 16),
      preferredPitchClass: validPitchClass,
      pitchSource: validSource,
      pitchConfirmedAt: profile.pitchConfirmedAt
        ? String(profile.pitchConfirmedAt).slice(0, 64)
        : null,
      registerComfort: profile.registerComfort,
      experienceLevel: profile.experienceLevel,
      preferredLanguages: profile.preferredLanguages.slice(0, 12),
      likedSongIds: profile.likedSongIds.slice(0, 200),
      dislikedSongIds: profile.dislikedSongIds.slice(0, 200),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

/**
 * Loads catalog songs with cursor pagination and strict runtime validation.
 * Never silently drops malformed records — reports every parse error visibly.
 */
export async function fetchCatalogSongsFromDb(
  maxTotal = 1200
): Promise<CatalogLoadResult> {
  if (!auth.currentUser?.emailVerified) {
    return { songs: [], parseErrors: [], migratedCount: 0, totalDocs: 0, hasMore: false };
  }
  const path = 'songs';
  const pageSize = 200;
  const songs: SongMaster[] = [];
  const parseErrors: ParseIssue[] = [];
  let migratedCount = 0;
  let totalDocs = 0;
  let lastDoc: QueryDocumentSnapshot | null = null;
  let hasMore = false;

  try {
    while (totalDocs < maxTotal) {
      const batchLimit = Math.min(pageSize, maxTotal - totalDocs);
      const q: Query<DocumentData> = lastDoc
        ? query(
            collection(db, path),
            where('visibility', '==', 'catalog'),
            orderBy('songId'),
            startAfter(lastDoc),
            limit(batchLimit)
          )
        : query(
            collection(db, path),
            where('visibility', '==', 'catalog'),
            orderBy('songId'),
            limit(batchLimit)
          );

      const snap: QuerySnapshot<DocumentData> = await getDocs(q);
      if (snap.empty) break;

      totalDocs += snap.size;
      snap.forEach((d: QueryDocumentSnapshot<DocumentData>) => {
        const data = d.data();
        const parsed = parseStoredSongRecord(data.payloadJson, d.id);
        if (parsed.ok) {
          if (parsed.migratedFromVersion !== null) migratedCount++;
          if (parsed.warnings.length > 0) {
            parseErrors.push({
              collection: path,
              docId: d.id,
              reason: `Sanitized on load: ${parsed.warnings.join(' ')}`,
            });
          }
          songs.push(parsed.song);
        } else {
          parseErrors.push({
            collection: path,
            docId: parsed.docId,
            reason: parsed.error,
            rawPreview: parsed.rawPreview,
          });
        }
      });

      if (snap.size < batchLimit) {
        hasMore = false;
        break;
      }
      lastDoc = snap.docs[snap.docs.length - 1];
      hasMore = totalDocs >= maxTotal;
    }

    return { songs, parseErrors, migratedCount, totalDocs, hasMore };
  } catch (error) {
    // Fallback without orderBy('songId') in case a composite index is missing in Firestore
    const msg = error instanceof Error ? error.message.toLowerCase() : '';
    if (msg.includes('index')) {
      try {
        const fallbackSnap = await getDocs(
          query(collection(db, path), where('visibility', '==', 'catalog'), limit(200))
        );
        fallbackSnap.forEach((d) => {
          totalDocs++;
          const data = d.data();
          const parsed = parseStoredSongRecord(data.payloadJson, d.id);
          if (parsed.ok) {
            if (parsed.migratedFromVersion !== null) migratedCount++;
            songs.push(parsed.song);
          } else {
            parseErrors.push({
              collection: path,
              docId: parsed.docId,
              reason: parsed.error,
              rawPreview: parsed.rawPreview,
            });
          }
        });
        return {
          songs,
          parseErrors,
          migratedCount,
          totalDocs,
          hasMore: fallbackSnap.size >= 200,
        };
      } catch (innerErr) {
        handleFirestoreError(innerErr, OperationType.LIST, path);
      }
    }
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function upsertCatalogSong(song: SongMaster): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Sign in required to save songs.');
  const safeId = sanitizeId(song.songId);
  const path = `songs/${safeId}`;

  const serialized = serializeSongForStorage({ ...song, songId: safeId });
  if (!serialized.ok) {
    throw new Error(serialized.error);
  }

  try {
    const ref = doc(db, 'songs', safeId);
    const existing = await getDoc(ref);
    if (existing.exists()) {
      await updateDoc(ref, {
        songName: song.songName.slice(0, 180),
        language: song.language.slice(0, 64),
        category: song.category.slice(0, 64),
        artist: song.artist.slice(0, 180),
        verificationStatus: song.verificationStatus,
        payloadJson: serialized.json,
        updatedByUid: uid,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        songId: safeId,
        visibility: 'catalog',
        songName: song.songName.slice(0, 180),
        language: song.language.slice(0, 64),
        category: song.category.slice(0, 64),
        artist: song.artist.slice(0, 180),
        verificationStatus: song.verificationStatus,
        payloadJson: serialized.json,
        updatedByUid: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteCatalogSong(songId: string): Promise<void> {
  const safeId = sanitizeId(songId);
  const path = `songs/${safeId}`;
  try {
    await deleteDoc(doc(db, 'songs', safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function fetchCustomEventsFromDb(): Promise<EventCategory[]> {
  if (!auth.currentUser?.emailVerified) return [];
  const path = 'events';
  try {
    const q = query(
      collection(db, path),
      where('visibility', '==', 'catalog'),
      limit(50)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      const subNames = Array.isArray(data.subEvents) ? data.subEvents : [];
      return {
        eventId: data.eventId,
        name: data.name,
        description: data.description,
        isCustom: true,
        subEvents: subNames.map((n: string, idx: number) => ({
          subEventId: `${data.eventId}_sub_${idx}`,
          name: n,
          description: 'Custom event subcategory.',
          typicalAudience: ['General Audience'],
          recommendedFormats: ['solo_male', 'solo_female', 'duet_mixed'],
        })),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveCustomEvent(ev: EventCategory): Promise<void> {
  const safeId = sanitizeId(ev.eventId);
  const path = `events/${safeId}`;
  try {
    const ref = doc(db, 'events', safeId);
    const exists = await getDoc(ref);
    const subEvents = ev.subEvents.map((s) => s.name.slice(0, 100)).slice(0, 25);
    if (exists.exists()) {
      await updateDoc(ref, {
        name: ev.name.slice(0, 100),
        description: ev.description.slice(0, 400),
        subEvents,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        eventId: safeId,
        visibility: 'catalog',
        name: ev.name.slice(0, 100),
        description: ev.description.slice(0, 400),
        subEvents,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function submitSongCandidate(
  candidate: Omit<SongCandidateRecord, 'createdAt' | 'updatedAt'>
): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Sign in required to submit candidates.');
  const safeId = sanitizeId(candidate.candidateId);
  const path = `songCandidates/${safeId}`;

  const serialized = serializeSongForStorage(candidate.proposedSong);
  if (!serialized.ok) {
    throw new Error(serialized.error);
  }

  try {
    await setDoc(doc(db, 'songCandidates', safeId), {
      candidateId: safeId,
      submittedBy: uid,
      songName: candidate.songName.slice(0, 180),
      artist: candidate.artist.slice(0, 180),
      language: candidate.language.slice(0, 64),
      sourceName: candidate.sourceName.slice(0, 80),
      sourceUrl: candidate.sourceUrl.slice(0, 400),
      status: 'pending',
      payloadJson: serialized.json,
      reviewerNote: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function fetchSongCandidatesFromDb(
  maxTotal = 1200
): Promise<{
  candidates: SongCandidateRecord[];
  parseErrors: ParseIssue[];
}> {
  const uid = auth.currentUser?.uid;
  if (!uid || !auth.currentUser?.emailVerified) return { candidates: [], parseErrors: [] };
  const path = 'songCandidates';
  const parseErrors: ParseIssue[] = [];
  const candidates: SongCandidateRecord[] = [];
  const isAdmin = isCurrentUserAdmin();
  const pageSize = 200;
  let lastDoc: QueryDocumentSnapshot | null = null;
  let fetched = 0;

  try {
    while (fetched < maxTotal) {
      const batchLimit = Math.min(pageSize, maxTotal - fetched);
      const q: Query<DocumentData> = isAdmin
        ? lastDoc
          ? query(collection(db, path), orderBy('candidateId'), startAfter(lastDoc), limit(batchLimit))
          : query(collection(db, path), orderBy('candidateId'), limit(batchLimit))
        : query(collection(db, path), where('submittedBy', '==', uid), limit(batchLimit));

      const snap = await getDocs(q);
      if (snap.empty) break;
      fetched += snap.size;

      for (const d of snap.docs) {
        const data = d.data();
        const parsed = parseStoredCandidateRecord(data.payloadJson);
        if (!parsed.ok) {
          parseErrors.push({
            collection: path,
            docId: d.id,
            reason: parsed.error,
          });
        } else if (parsed.warnings.length > 0) {
          parseErrors.push({
            collection: path,
            docId: d.id,
            reason: parsed.warnings.join(' '),
          });
        }
        candidates.push({
          candidateId: data.candidateId,
          submittedBy: data.submittedBy,
          songName: data.songName,
          artist: data.artist,
          language: data.language,
          sourceName: data.sourceName,
          sourceUrl: data.sourceUrl,
          status: data.status,
          reviewerNote: data.reviewerNote ?? '',
          duplicateMatchId: null,
          proposedSong: parsed.ok ? parsed.proposedSong : {},
          createdAt: data.createdAt?.toDate?.()?.toISOString?.() ?? new Date().toISOString(),
          updatedAt: data.updatedAt?.toDate?.()?.toISOString?.() ?? new Date().toISOString(),
        });
      }

      if (!isAdmin || snap.size < batchLimit) break;
      lastDoc = snap.docs[snap.docs.length - 1];
    }
    return { candidates, parseErrors };
  } catch (error) {
    const msg = error instanceof Error ? error.message.toLowerCase() : '';
    if (msg.includes('index') && isAdmin) {
      const snap = await getDocs(query(collection(db, path), limit(250)));
      const fallbackCandidates: SongCandidateRecord[] = snap.docs.map((d) => {
        const data = d.data();
        const parsed = parseStoredCandidateRecord(data.payloadJson);
        return {
          candidateId: data.candidateId,
          submittedBy: data.submittedBy,
          songName: data.songName,
          artist: data.artist,
          language: data.language,
          sourceName: data.sourceName,
          sourceUrl: data.sourceUrl,
          status: data.status,
          reviewerNote: data.reviewerNote ?? '',
          duplicateMatchId: null,
          proposedSong: parsed.ok ? parsed.proposedSong : {},
          createdAt: data.createdAt?.toDate?.()?.toISOString?.() ?? new Date().toISOString(),
          updatedAt: data.updatedAt?.toDate?.()?.toISOString?.() ?? new Date().toISOString(),
        };
      });
      return { candidates: fallbackCandidates, parseErrors };
    }
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function updateSongCandidateStatus(
  candidateId: string,
  status: 'approved' | 'rejected',
  reviewerNote: string
): Promise<void> {
  const safeId = sanitizeId(candidateId);
  const path = `songCandidates/${safeId}`;
  try {
    await updateDoc(doc(db, 'songCandidates', safeId), {
      status,
      reviewerNote: reviewerNote.slice(0, 400),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function savePitchAnalysisToDb(
  result: PitchAnalysisResult,
  songId = '',
  isPublic = false
): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Sign in required to persist pitch analysis history.');
  const safeId = sanitizeId(result.analysisId);
  const path = `pitchAnalyses/${safeId}`;
  try {
    await setDoc(doc(db, 'pitchAnalyses', safeId), {
      analysisId: safeId,
      userId: uid,
      songId: songId ? sanitizeId(songId) : '',
      label: result.label.slice(0, 140),
      sourceType: result.sourceType,
      algorithmVersion: result.algorithmVersion.slice(0, 64),
      sampleRate: Math.round(result.sampleRate),
      durationSec: Number(result.durationSec),
      minHz: Number(result.minHz),
      maxHz: Number(result.maxHz),
      medianHz: Number(result.medianHz),
      voicedRatio: Number(result.voicedRatio),
      confidence: Number(result.confidence),
      tonicSa: result.tonicSa.slice(0, 16),
      swaraSummary: result.swaraStats.slice(0, 12).map((s) => s.swara),
      isPublic,
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function fetchPitchAnalysesFromDb(): Promise<
  Array<{
    analysisId: string;
    label: string;
    songId: string;
    sourceType: string;
    algorithmVersion: string;
    minHz: number;
    maxHz: number;
    medianHz: number;
    tonicSa: string;
    confidence: number;
    swaraSummary: string[];
    createdAt: string;
  }>
> {
  const uid = auth.currentUser?.uid;
  if (!uid || !auth.currentUser?.emailVerified) return [];
  const path = 'pitchAnalyses';
  try {
    const q = query(collection(db, path), where('userId', '==', uid), limit(40));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        analysisId: data.analysisId,
        label: data.label,
        songId: data.songId ?? '',
        sourceType: data.sourceType,
        algorithmVersion: data.algorithmVersion,
        minHz: Number(data.minHz),
        maxHz: Number(data.maxHz),
        medianHz: Number(data.medianHz),
        tonicSa: String(data.tonicSa),
        confidence: Number(data.confidence),
        swaraSummary: Array.isArray(data.swaraSummary) ? data.swaraSummary : [],
        createdAt: data.createdAt?.toDate?.()?.toISOString?.() ?? new Date().toISOString(),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function submitFeedbackToDb(
  entry: Omit<FeedbackRecord, 'createdAt' | 'updatedAt' | 'reviewStatus' | 'reviewerNote'>
): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Sign in required to submit feedback.');
  const safeId = sanitizeId(entry.feedbackId);
  const path = `feedback/${safeId}`;
  try {
    await setDoc(doc(db, 'feedback', safeId), {
      feedbackId: safeId,
      userId: uid,
      songId: entry.songId.slice(0, 128),
      songName: entry.songName.slice(0, 180),
      eventId: entry.eventId.slice(0, 128),
      feedbackCategory: entry.feedbackCategory,
      explanation: entry.explanation.slice(0, 600),
      reviewStatus: 'pending',
      reviewerNote: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function fetchFeedbackFromDb(): Promise<FeedbackRecord[]> {
  const uid = auth.currentUser?.uid;
  if (!uid || !auth.currentUser?.emailVerified) return [];
  const path = 'feedback';
  try {
    const q = isCurrentUserAdmin()
      ? query(collection(db, path), limit(300))
      : query(collection(db, path), where('userId', '==', uid), limit(100));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        feedbackId: data.feedbackId,
        userId: data.userId,
        songId: data.songId,
        songName: data.songName,
        eventId: data.eventId,
        feedbackCategory: data.feedbackCategory,
        explanation: data.explanation,
        reviewStatus: data.reviewStatus,
        reviewerNote: data.reviewerNote ?? '',
        createdAt: data.createdAt?.toDate?.()?.toISOString?.() ?? new Date().toISOString(),
        updatedAt: data.updatedAt?.toDate?.()?.toISOString?.() ?? new Date().toISOString(),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function reviewFeedbackInDb(
  feedbackId: string,
  reviewStatus: 'approved' | 'rejected',
  reviewerNote: string
): Promise<void> {
  const safeId = sanitizeId(feedbackId);
  const path = `feedback/${safeId}`;
  try {
    await updateDoc(doc(db, 'feedback', safeId), {
      reviewStatus,
      reviewerNote: reviewerNote.slice(0, 400),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function recordCorrectionHistory(
  entry: Omit<CorrectionHistoryEntry, 'createdAt' | 'approvedByUid'>
): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  const safeId = sanitizeId(entry.correctionId);
  const path = `correctionHistory/${safeId}`;
  try {
    await setDoc(doc(db, 'correctionHistory', safeId), {
      correctionId: safeId,
      visibility: 'catalog',
      songId: entry.songId.slice(0, 128),
      songName: (entry.songName || entry.songId).slice(0, 180),
      field: entry.field.slice(0, 80),
      previousValue: entry.previousValue.slice(0, 500),
      newValue: entry.newValue.slice(0, 500),
      sourceFeedbackId: entry.sourceFeedbackId.slice(0, 128),
      approvedByUid: uid,
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function fetchCorrectionHistoryFromDb(): Promise<CorrectionHistoryEntry[]> {
  if (!auth.currentUser?.emailVerified) return [];
  const path = 'correctionHistory';
  try {
    const q = query(collection(db, path), where('visibility', '==', 'catalog'), limit(200));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        correctionId: data.correctionId,
        songId: data.songId,
        songName: typeof data.songName === 'string' && data.songName.trim() ? data.songName : data.songId,
        field: data.field,
        previousValue: data.previousValue,
        newValue: data.newValue,
        sourceFeedbackId: data.sourceFeedbackId,
        approvedByUid: data.approvedByUid,
        createdAt: data.createdAt?.toDate?.()?.toISOString?.() ?? new Date().toISOString(),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function submitLyricsReviewToDb(
  entry: Omit<LyricsReviewRecord, 'createdAt' | 'updatedAt' | 'reviewStatus' | 'lyricsExcerpt'>
): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Sign in required to save lyrics intelligence suggestions.');
  const safeId = sanitizeId(entry.reviewId);
  const path = `lyricsReviews/${safeId}`;
  try {
    await setDoc(doc(db, 'lyricsReviews', safeId), {
      reviewId: safeId,
      submittedBy: uid,
      songId: entry.songId.slice(0, 128),
      songName: entry.songName.slice(0, 180),
      lyricsSource: entry.lyricsSource.slice(0, 160),
      detectedLanguage: entry.detectedLanguage.slice(0, 64),
      suggestedThemes: entry.suggestedThemes.slice(0, 12),
      suggestedMoods: entry.suggestedMoods.slice(0, 12),
      suggestedEvents: entry.suggestedEvents.slice(0, 12),
      suggestedAudience: entry.suggestedAudience.slice(0, 12),
      rationale: entry.rationale.slice(0, 600),
      reviewStatus: 'pending',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function fetchLyricsReviewsFromDb(): Promise<LyricsReviewRecord[]> {
  const uid = auth.currentUser?.uid;
  if (!uid || !auth.currentUser?.emailVerified) return [];
  const path = 'lyricsReviews';
  try {
    const q = isCurrentUserAdmin()
      ? query(collection(db, path), limit(60))
      : query(collection(db, path), where('submittedBy', '==', uid), limit(30));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        reviewId: data.reviewId,
        submittedBy: data.submittedBy,
        songId: data.songId,
        songName: data.songName,
        lyricsSource: data.lyricsSource,
        lyricsExcerpt: '',
        detectedLanguage: data.detectedLanguage,
        suggestedThemes: Array.isArray(data.suggestedThemes) ? data.suggestedThemes : [],
        suggestedMoods: Array.isArray(data.suggestedMoods) ? data.suggestedMoods : [],
        suggestedEvents: Array.isArray(data.suggestedEvents) ? data.suggestedEvents : [],
        suggestedAudience: Array.isArray(data.suggestedAudience) ? data.suggestedAudience : [],
        rationale: data.rationale,
        reviewStatus: data.reviewStatus,
        createdAt: data.createdAt?.toDate?.()?.toISOString?.() ?? new Date().toISOString(),
        updatedAt: data.updatedAt?.toDate?.()?.toISOString?.() ?? new Date().toISOString(),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function updateLyricsReviewStatus(
  reviewId: string,
  reviewStatus: 'approved' | 'rejected',
  suggestedThemes: string[],
  suggestedMoods: string[],
  suggestedEvents: string[],
  suggestedAudience: string[]
): Promise<void> {
  const safeId = sanitizeId(reviewId);
  const path = `lyricsReviews/${safeId}`;
  try {
    await updateDoc(doc(db, 'lyricsReviews', safeId), {
      reviewStatus,
      suggestedThemes: suggestedThemes.slice(0, 12),
      suggestedMoods: suggestedMoods.slice(0, 12),
      suggestedEvents: suggestedEvents.slice(0, 12),
      suggestedAudience: suggestedAudience.slice(0, 12),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

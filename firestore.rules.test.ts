/**
 * SECURITY RULE SPECIFICATION — NOT AN EXECUTABLE TEST SUITE IN THIS ENVIRONMENT
 * Status: UNEXECUTED SPECIFICATION (excluded from `npm test`).
 *
 * Defines 13 adversarial "Dirty Dozen" cases matching the actual PitchMatch
 * Firestore collections in firebase-blueprint.json and firestore.rules.
 * Executing these cases live requires the Firebase Emulator Suite and
 * `@firebase/rules-unit-testing`, which are NOT installed in this container.
 */
export interface DirtyDozenCase {
  id: number;
  name: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  path: string;
  authUid: string | null;
  emailVerified: boolean;
  payload?: Record<string, unknown>;
  expectedResult: 'PERMISSION_DENIED';
}

export const DIRTY_DOZEN_CASES: DirtyDozenCase[] = [
  {
    id: 1,
    name: 'Unauthenticated user profile read',
    operation: 'get',
    path: 'users/alice',
    authUid: null,
    emailVerified: false,
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 2,
    name: 'Cross-user profile hijack',
    operation: 'create',
    path: 'users/alice',
    authUid: 'bob',
    emailVerified: true,
    payload: { uid: 'bob', displayName: 'Bob', role: 'performer' },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 3,
    name: 'Unverified email profile creation',
    operation: 'create',
    path: 'users/bob',
    authUid: 'bob',
    emailVerified: false,
    payload: { uid: 'bob', displayName: 'Bob', role: 'performer' },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 4,
    name: 'Self-privilege escalation to admin role',
    operation: 'create',
    path: 'users/alice',
    authUid: 'alice',
    emailVerified: true,
    payload: { uid: 'alice', displayName: 'Alice', role: 'admin' },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 5,
    name: 'Invalid pitchSource enum injection on user profile',
    operation: 'update',
    path: 'users/alice',
    authUid: 'alice',
    emailVerified: true,
    payload: { pitchSource: 'fabricated_ai_guess' },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 6,
    name: 'Invalid preferredPitchClass value injection',
    operation: 'update',
    path: 'users/alice',
    authUid: 'alice',
    emailVerified: true,
    payload: { preferredPitchClass: 'H#' },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 7,
    name: 'Non-admin catalog song write attempt',
    operation: 'create',
    path: 'songs/song_fake_001',
    authUid: 'alice',
    emailVerified: true,
    payload: { songId: 'song_fake_001', visibility: 'catalog', songName: 'Unauthorized' },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 8,
    name: 'Non-admin custom event taxonomy mutation',
    operation: 'update',
    path: 'events/custom_event_1',
    authUid: 'alice',
    emailVerified: true,
    payload: { name: 'Tampered Event' },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 9,
    name: 'User listing other users songCandidates',
    operation: 'list',
    path: 'songCandidates',
    authUid: 'bob',
    emailVerified: true,
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 10,
    name: 'Overwrite attempt on immutable pitchAnalyses record',
    operation: 'update',
    path: 'pitchAnalyses/pa_1',
    authUid: 'alice',
    emailVerified: true,
    payload: { medianHz: 999 },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 11,
    name: 'Client forging pre-approved feedback status on create',
    operation: 'create',
    path: 'feedback/fb_1',
    authUid: 'alice',
    emailVerified: true,
    payload: { feedbackId: 'fb_1', userId: 'alice', reviewStatus: 'approved', reviewerNote: 'self-approved' },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 12,
    name: 'Delete/update attempt on immutable correctionHistory log',
    operation: 'delete',
    path: 'correctionHistory/corr_1',
    authUid: 'alice',
    emailVerified: true,
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 13,
    name: 'Shadow field injection in lyricsReviews',
    operation: 'create',
    path: 'lyricsReviews/lyr_1',
    authUid: 'alice',
    emailVerified: true,
    payload: { reviewId: 'lyr_1', submittedBy: 'alice', reviewStatus: 'pending', adminOverride: true },
    expectedResult: 'PERMISSION_DENIED',
  },
];

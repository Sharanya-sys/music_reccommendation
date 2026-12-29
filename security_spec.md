# Security Specification — PitchMatch

> **Verification Status Notice:** Static linting of `firestore.rules` (`npx eslint firestore.rules`) is executable in this environment. The Firebase Local Emulator (`@firebase/rules-unit-testing`) is **not** installed or running here, so dynamic adversarial tests listed in `firestore.rules.test.ts` remain **UNEXECUTED SPECIFICATIONS**.

## 1. Actual Collection Invariants (`firestore.rules`)
1. **Default Deny**: All unmatched paths default to `allow read, write: if false;`.
2. **Email Verification Gate**: Authenticated reads and writes require `request.auth.token.email_verified == true`.
3. **Role & Ownership Isolation**:
   - `/admins/{adminUid}`: only owner or existing admin may `get`; `list` denied; only admin may write.
   - `/users/{userId}`: only owner or admin may `get`/`delete`; `list` denied; `role` escalation to `'admin'` blocked on non-admin create/update.
   - `/songs/{songId}`, `/events/{eventId}`: readable by verified users when `visibility == 'catalog'`; writable only by admin.
   - `/songCandidates/{candidateId}`, `/lyricsReviews/{reviewId}`: readable by submitter or admin; users may only create with `status == 'pending'`; admin updates transitions from `'pending'`.
   - `/pitchAnalyses/{analysisId}`: readable by owner, admin, or when `isPublic == true`; immutable (`allow update: if false;`).
   - `/feedback/{feedbackId}`: readable by owner or admin; created strictly `'pending'` with empty `reviewerNote`; admin resolves from `'pending'`.
   - `/correctionHistory/{correctionId}`: append-only immutable audit log created by admin (`allow update, delete: if false;`).
4. **Immutable Ownership & Temporal Integrity**: IDs, `createdAt`, and ownership fields (`uid`, `userId`, `submittedBy`) cannot change after creation. `createdAt` and `updatedAt` must equal `request.time`.
5. **Bounded List Validation (CEL Limitations)**:
   - Firestore Rules CEL has no loops and caps total expression evaluations per request.
   - Lists capped at **12** (`preferredLanguages`, `suggestedThemes`, `suggestedMoods`, `suggestedEvents`, `suggestedAudience`), **16** (`swaraSummary`), and **25** (`subEvents`) validate **every element** (`0..N-1`).
   - ID lists capped at **200** (`likedSongIds`, `dislikedSongIds`) validate `size() <= 200`, indices `0..9`, and the final element `arr[arr.size() - 1]` in Firestore Rules; interior elements `10..198` are additionally validated client-side in `src/services/firestoreService.ts`.

## 2. Adversarial Cases (`firestore.rules.test.ts` — UNEXECUTED SPECIFICATION)
Dynamic emulator checks cover:
1. Unauthenticated read/write denial across all collections.
2. Unverified email denial (`email_verified: false`).
3. Cross-user profile and private record read/write hijacks.
4. Self-privilege escalation (`role: 'admin'`) on `/users/{uid}`.
5. Extra/shadow field injection blocked by `hasOnly`.
6. Invalid/oversized document IDs blocked by `isValidId`.
7. Timestamp forgery (`createdAt != request.time`).
8. Immutable audit mutations on `/pitchAnalyses` and `/correctionHistory`.
9. Non-admin writes to `/songs`, `/events`, and `/correctionHistory`.
10. Oversized lists and invalid element types in bounded string/ID lists.

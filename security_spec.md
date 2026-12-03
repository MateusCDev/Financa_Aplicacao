# Security Specification — Casa em Dia Firestore Rules

## 1. Data Invariants

1. **Single Authorized Owner**: Only an authenticated Google account whose verified email equals `mateus.cesararaujo@gmail.com` (`request.auth.token.email_verified == true`) may read or write any document in the Casa em Dia Firestore database.
2. **Master Gate Isolation**: Every subcollection document (`members`, `entries`, `budgets`, `removed`, `bankConnections`) under `/households/{ownerUid}` requires an existing parent `/households/{ownerUid}` owned by `request.auth.uid == ownerUid` on single-document operations, and matches `resource.data.ownerUid == request.auth.uid` on `list` queries without invoking `get()`.
3. **Strict Path IDs**: Every document ID (`ownerUid`, `memberId`, `entryDocId`, `budgetDocId`, `removedDocId`, `connectionDocId`) must match `^[a-zA-Z0-9_\-]+$` with length `<= 128` on all single-document operations (`get`, `create`, `update`, `delete`).
4. **No Shadow Fields**: Every `create` enforces `keys().hasAll(...)` and `keys().hasOnly(...)`; every `update` enforces `isValid[Entity](incoming())` and `incoming().diff(existing()).affectedKeys().hasOnly(...)`.
5. **Temporal & Identity Immutability**: `ownerUid`, `ownerEmail`, `itemId`, and `createdAt` are immutable after creation; `createdAt == request.time` on `create` and `updatedAt == request.time` on `update`.
6. **Bounded Fields & Arrays**: Every string enforces a `.size()` upper bound matching `firebase-blueprint.json`; `matchedIds` is bounded to `size() <= 2` with element type checks; `BankConnection.itemId` must match a 36-character UUID.

## 2. The "Dirty Dozen" Adversarial Payloads (All Must Fail with `PERMISSION_DENIED`)

1. **Unauthenticated Read/Write**: `request.auth == null` reading `/households/uid1/entries/e1`.
2. **Unauthorized Email Login**: Signed-in user with verified email `intruder@gmail.com` attempting to create `/households/uid2`.
3. **Unverified Email Spoofing**: Signed-in user with `email: 'mateus.cesararaujo@gmail.com'` and `email_verified: false` attempting to read or create `/households/uid1`.
4. **Cross-UID Path Spoofing**: Authorized owner (`uid1`) attempting to write under `/households/otherUid/entries/e1` or setting `ownerUid: 'otherUid'`.
5. **Shadow Field Injection (Create)**: Creating a `FinancialEntry` with an extra ghost field `{ ..., isAdmin: true }`.
6. **Shadow Field Injection (Update)**: Updating a `FamilyMember` with an extra ghost field `{ name: 'Ana', role: 'admin', updatedAt: serverTimestamp() }`.
7. **Immutable Field Tampering**: Updating a `FinancialEntry` to change `ownerUid` or `createdAt`, or updating a `BankConnection` to change `itemId`.
8. **Client Timestamp Forgery**: Creating a `MonthlyBudget` with a client-forged `createdAt` timestamp instead of `request.time`.
9. **ID Poisoning**: Creating `/households/uid1/members/../../evil` or an ID exceeding 128 characters.
10. **Value / Type Poisoning**: Creating a `FinancialEntry` with `cents: -500`, `cents: "1000"`, `type: "hacked"`, or a `BankConnection` with a non-UUID `itemId`.
11. **Unbounded Array / Invalid Element Type**: Creating a `FinancialEntry` with `matchedIds: ["a", "b", "c"]` (exceeds max 2) or `matchedIds: [123]`.
12. **Orphaned Subcollection Write**: Creating `/households/uid1/entries/e1` or `/households/uid1/bankConnections/conn_1` when the parent `/households/uid1` document does not exist.

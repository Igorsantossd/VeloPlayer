# Security Specification — VeloPlayer

## Data Invariants
1. Every document under `/workspaces/{ownerId}` and its subcollections (`servers`, `devices`, `playlists`) belongs strictly to the verified authenticated user whose `uid` matches both the path wildcard `ownerId` and `data.ownerId`.
2. Unauthenticated users and users with unverified emails (`email_verified != true`) cannot read or write any workspace document.
3. Document IDs must match `^[a-zA-Z0-9_-]+$` and be at most 128 characters on single-document operations.
4. `ownerId` and `createdAt` are immutable after creation; `createdAt` on create and `updatedAt` on create/update must equal `request.time`.
5. No shadow/unknown fields are permitted on create (`hasAll` + `hasOnly`) or update (`affectedKeys().hasOnly(...)`).
6. String lengths, enums, URL prefixes (`https?://`), MAC format, deviceKey format, and ISO date format (`YYYY-MM-DD`) are enforced strictly in rules and client validation.
7. List queries require `isOwner(ownerId)` and `resource.data.ownerId == request.auth.uid`.
8. When a device references a non-empty `serverId` on create or server reassignment, the server document must exist under the same owner's workspace.

## Dirty Dozen Adversarial Payloads (Expected: PERMISSION_DENIED)
1. **Cross-tenant read/write:** User B attempts `get` or `list` on `/workspaces/userA/devices`.
2. **Identity spoofing on create:** User A creates a device under `/workspaces/userA/devices/dev1` with `ownerId: "userB"`.
3. **Unverified email write:** Authenticated user with `email_verified: false` creates `/workspaces/userA`.
4. **Shadow field on create:** User A creates a server with extra field `isAdmin: true`.
5. **Shadow field on update:** User A updates a device with extra field `bypassLimit: true`.
6. **Immutable field hijack:** User A updates `ownerId` or `createdAt` on an existing playlist.
7. **Timestamp forgery:** User A creates a workspace with client-provided `createdAt` not equal to `request.time`.
8. **ID poisoning:** User A creates a device with ID `bad id with spaces!!!` or >128 chars.
9. **Invalid MAC format:** User A creates a device with `macAddress: "not-a-mac"`.
10. **Invalid URL scheme (javascript:/data:):** User A saves a playlist with `url: "javascript:alert(1)"` or logo `logoUrl: "javascript:alert(1)"`.
11. **Oversized string DoS:** User A updates `disclaimerText` with a 2,000-character string.
12. **Orphaned server reference:** User A creates a device with `serverId: "non_existent_server_id"`.

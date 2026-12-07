# Managed Vault invariants: model and evidence

Run `npm test -- tests/unit/workspace/private-vault-integrity.property.test.ts tests/unit/workspace/private-vault-repository.test.ts`. The tests execute the production methods selected by `src/app/app-services.ts`, not an alternate implementation. They use synthetic strings and a deterministic storage double; no device I/O, timing speedup or native durability is claimed.

## Finite state argument

For one document, write `C` for the durable catalog entry (ID, path, verified content hash), `D[p]` for the document bytes at path p, and `B[id]` for a private backup. Assume one repository instance, no external writes during an operation, collision-free hashes on the chosen data, and storage operations that either have no effect or completely apply their documented effect. The catalog JSON stays intact. A rejected call can have already applied its effect. Crash/reopen discards the operation's JS continuation; it does not perform rollback.

For every catalog entry, either its named file matches its hash or its verified recovery slot does. Unrelated entries keep the same ID, path and bytes. A successful mutation agrees with the version visible after reopening. Proof by inspection of transitions, with old bytes O and new bytes N:

| Operation | Before catalog commit                                                                                                                  | After catalog commit                                                                 |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| Save      | Writing/verifying the draft and pending file does not touch O. Moving O to B preserves it. B still holds O when N replaces the target. | Target N was read back before C selected N. Removing B or the draft cannot change N. |
| Remove    | Moving O to B leaves a recoverable O under the old C.                                                                                  | No entry selects O. Private slot cleanup no longer affects document visibility.      |
| Rename    | Source O stays in place while a copy is written/read back at the destination.                                                          | C selects the verified destination; only then may the old path be removed.           |

Recovery selects bytes by C: when the target matches, stale backup cleanup cannot invalidate it. Otherwise a backup matching C is restored and read back. Fail closed rather than guessing if neither matches. An independently observed out-of-band edit without a backup may be read normally; a save using an explicitly matching base first reconciles that hash before moving it. Internal transaction paths cannot equal a document path (different fixed prefixes). Reads, including repairs, and writes share a FIFO promise tail in this instance; failed reads of list siblings are all settled before the next operation enters storage. This is not a cross-instance lock.

The executable checker starts from two independent notes. For each successful save/remove/rename trace it reopens every mutation prefix, then injects one rejection before / after each mutation and checks the catalog against the actual reopened bytes, including the unaffected note. Separate tests cover a paused reader/writer, legacy-slot filename collisions, unowned destinations, and an externally edited base. Seven families failed on the recorded baseline; the previous atomic-replace and recovery contract tests remain.

## Limits that change the conclusion

- Expo performs multiple native operations and writes catalog JSON directly; filesystem power loss, torn catalog JSON, a corrupt device that falsely acknowledges writes, simultaneously active repository instances and native path alias rules are outside this proof. Arbitrary recovery from such states would require a storage protocol/locking guarantees, not another unit test.
- The guarantee is catalog-visible consistency, not physical garbage collection. An interruption after a committed delete may leave an unreferenced private slot; an interrupted rename may leave an unindexed file. Its bytes are deliberately not auto-overwritten by a later create/rename. Secure erasure and automatic scavenging are not claimed.
- The bounded checker covers these three mutations from a healthy two-note state and selected interleavings, not every invariant in Mira's learning, AI, backup, WebView, linked-provider or native UI subsystems.

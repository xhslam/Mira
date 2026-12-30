# Android managed-vault write durability

The official 100010 package installed over 100009 with matching certificate and
version. The first isolated upgrade fixture reopened with an unavailable
workspace. Inspection showed that its catalog, note, history, and activity
files had zero bytes and timestamps from the older installation, before
100010 was installed. The original fixture was preserved; its missing bytes
cannot be reconstructed safely. The precise cause of that first fixture is not
proven (the emulator was stopped without an explicit filesystem sync).

A second isolated 100009 installation created an actual note and verified its
catalog and note bytes before upgrading. After force-stop/relaunch and an
in-place 100010 install, both SHA-256 digests were unchanged and the note list
displayed the old note. This disproves a universal upgrade incompatibility,
but not the underlying write-durability risk.

The legacy Expo adapter directly opens a target for writing; it does not
guarantee an atomic replace or fsync before returning. Android managed-vault
writes now use a native same-directory temporary file, file fsync, atomic
rename, and directory fsync. Managed moves no longer delete the target first.
The native path is constrained to the existing app-private vault root, uses
the same URI path interpretation as legacy reads, and does not change IDs,
catalog schema, content or storage location. No fallback to the old truncating
write is permitted on a native mutation failure. The non-Android adapter is
unchanged.

Invariant, assuming the filesystem honors rename and fsync: before rename,
the prior target remains intact; after rename, readers see the complete
replacement, never a partially written target. After file and directory sync
return successfully the replacement is durable under ordinary filesystem crash
semantics. A failure after rename is ambiguous completion, so errors propagate
and repository recovery must reconcile the durable catalog and transaction
slots. Disk hardware/virtualization failure can violate these assumptions;
this cannot recover already missing bytes.

The adapter tests verify delegation on paths with spaces and Unicode, and
that a rejected native mutation does not attempt a direct write/delete.

## Native validation (Android 35 ARM64 emulator)

A native validation APK built successfully, with 973 unit tests passing.
A fresh isolated emulator created a note using the real UI. It then repeated
the first test's exact stop pattern (force-stop, emulator kill, no manual
sync, no snapshot). Following reboot, catalog, note, history and activity
file hashes were identical to the pre-stop values. Android's package code
directory itself had disappeared during this emulator shutdown; the package
manager retained its registration. Reinstalling the exact same validation
APK without uninstalling restored launch. The active workspace ID, catalog,
note and history hashes persisted, and the old note was listed. File activity
updates on launch are expected. Learning and reader entry opened. This is
evidence that the storage change preserved the app-owned files even across
the observed emulator storage-loss scenario; it is not a guarantee against
arbitrary disk failure.

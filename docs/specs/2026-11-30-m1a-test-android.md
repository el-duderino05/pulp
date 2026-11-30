# Milestone 1a technical test: does Pulp's core build for Android?

Date: 2026-11-30. Part C, Task 7 of Plan 4.

**Not run on a device: tools not installed.** No Android NDK, Android Studio, phone or emulator was installed or used. Only the Rust compiler's Android target (`aarch64-linux-android`, the 64-bit ARM chip in almost every current phone) was added. The on-device test (Task 8) waits on Gonçalo's decision D4: whether to install Android Studio and use a phone or an emulator.

## In plain words

Pulp's core library (`pulp-core`) could not be built for Android as it stood. There were two causes, one of them a real problem, and both are now fixed in the code:

1. **The "trash" library has no Android version.** Pulp used it to move deleted files to the recycle bin. Android has no such bin that the library can reach. This was a real problem, not a missing-tool problem, so the NDK would not have fixed it. On Android, deleting now removes the item for good. The copy kept in Pulp's own history trash is made before this step, so nothing is lost.
2. **The file-checking library (`jsonschema`) came with an internet client built in.** That client needs a C compiler, which Pulp does not need, because Pulp works fully offline. It is now switched off. All of Pulp's tests still pass.

After both changes, `cargo check -p pulp-core --target aarch64-linux-android` succeeds with no NDK and no C compiler. That proves the code compiles for Android. It does not prove it runs on a phone.

## What was run, and what it said

1. `rustup target add aarch64-linux-android`: installed.
2. `cargo check -p pulp-core --target aarch64-linux-android` (before any change) failed in the `trash` crate, version 5.4.0. Errors, word for word:

```
error[E0433]: cannot find module or crate `platform` in this scope
   --> trash-5.4.0\src\lib.rs:106:35
106 |         Self { platform_specific: platform::PlatformTrashContext::new() }
    |                                   ^^^^^^^^ use of unresolved module or unlinked crate `platform`

error[E0599]: no method named `delete_all_canonicalized` found for reference `&TrashContext` in the current scope
   --> trash-5.4.0\src\lib.rs:155:14
155 |         self.delete_all_canonicalized(full_paths)
    |              ^^^^^^^^^^^^^^^^^^^^^^^^ method not found in `&TrashContext`

error[E0433]: cannot find module or crate `platform` in this scope
   --> trash-5.4.0\src\lib.rs:102:24
102 |     platform_specific: platform::PlatformTrashContext,
    |                        ^^^^^^^^ use of unresolved module or unlinked crate `platform`

Some errors have detailed explanations: E0433, E0599.
error: could not compile `trash` (lib) due to 3 previous errors
```

3. After fix 1, the same check failed in `aws-lc-sys` v0.47.0 (a C cryptography library), which needs a C compiler:

```
cargo:warning=Compiler family detection failed due to error: ToolNotFound: failed to find tool "aarch64-linux-android-clang": program not found (see https://docs.rs/cc/latest/cc/#compile-time-requirements for help)
cargo:warning=Compiler family detection failed due to error: ToolNotFound: failed to find tool "clang.exe": program not found (see https://docs.rs/cc/latest/cc/#compile-time-requirements for help)
error occurred in cc-rs: failed to find tool "clang.exe": program not found (see https://docs.rs/cc/latest/cc/#compile-time-requirements for help)
```

   The chain was `jsonschema` -> `reqwest` -> `rustls` -> `aws-lc-rs` -> `aws-lc-sys`. This one is a missing-NDK failure by itself, but the whole chain was unwanted, so fix 2 removed it instead of recording it as a gap.
4. After fix 2: `cargo check -p pulp-core --target aarch64-linux-android` finished with exit code 0.
5. `cargo test -p pulp-core` on Windows: all tests pass. `cargo check --workspace` on Windows: passes.

## Crates that need the NDK or a C compiler

- **Before the fixes:** `aws-lc-sys` (needs a C compiler; pulled in by `jsonschema`'s default features through `reqwest` and `rustls`). Also in that chain: `jni` and `rustls-platform-verifier-android`, which are Android-specific glue and compiled fine.
- **After the fixes:** none. The `cc` build helper does not appear anywhere in the Android dependency list of `pulp-core`.
- **Not checked:** the Tauri shell (`src-tauri`) for Android. Building it needs the full Android toolchain (NDK, Android SDK, Java), so it is part of Task 8, not this test.

## Code changes

- `fix(core): delete for good on Android, where the trash crate cannot build`. The `trash` crate becomes a non-Android dependency. A small helper, `remove_permanently`, deletes a file or a whole folder. Its test runs on the desktop. A second test, which runs only on an Android device, checks that `discard` really deletes.
- `fix(core): turn off jsonschema default features`. No test change was needed; the existing schema tests cover it.

## Not verified

- The Android-only test has never run, because no device was available.
- The Plan 4 line in the milestone spec has no table row to update, so it was left unchanged.
- Other Android targets (32-bit ARM, x86) were not checked; they use the same code path.

## Waiting on Gonçalo

Decision D4: install Android Studio and use a phone or an emulator? If yes, Task 8 runs the app and this test on a device. If no, this document is the final result for Part C.

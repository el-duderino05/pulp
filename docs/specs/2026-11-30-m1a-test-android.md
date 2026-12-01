# Milestone 1a technical test: does Pulp's core build for Android?

Date: 2026-11-30. Part C, Task 7 of Plan 4.

**Compile check only: no device or emulator was used.** No Android NDK, Android Studio, phone or emulator was installed or used. The only target checked was the Rust compiler's 64-bit ARM Android target (`aarch64-linux-android`), and only by compiling. No phone of any make or model has run Pulp, so whether it works on any particular phone is not known. The on-device test (Task 8) waits on Gonçalo's decision D4: whether to install Android Studio and use a phone or an emulator.

## In plain words

Pulp's core library (`pulp-core`) could not be built for Android as it stood. There were two causes, one of them a real problem, and both are now fixed in the code:

1. **The "trash" library has no Android version.** Pulp used it to move deleted files to the recycle bin. Android has no such bin that the library can reach. This was a real problem, not a missing-tool problem, so the NDK would not have fixed it. On Android, deleting now removes the item for good. **This has a consequence.** Pulp has its own trash, where deleted items wait to be restored. When someone uses "Delete from trash" or "Empty trash" in Pulp, Pulp then also sends the item to the computer's recycle bin, as the master design requires. Android has no recycle bin to send it to, so on Android emptying Pulp's trash deletes for good, and on a computer it goes to the recycle bin. Deleting an item into Pulp's trash is still safe on Android; only the final emptying is permanent.
2. **The file-checking library (`jsonschema`) came with an internet client built in.** That client needs a C compiler, which Pulp does not need, because Pulp works fully offline. It is now switched off. All of Pulp's tests still pass.

After both changes, `cargo check -p pulp-core --target aarch64-linux-android` succeeds with no NDK and no C compiler. That proves the code compiles for Android. It does not prove it runs on a phone.

## What was run, and what it said

1. `rustup target add aarch64-linux-android`: installed.
2. `cargo check -p pulp-core --target aarch64-linux-android` (before any change) failed in two places in the same run: the `trash` crate, version 5.4.0 (errors below, word for word, with full paths), and `aws-lc-sys` (point 3). Cargo printed `Compiling aws-lc-sys v0.47.0` first, then:

```
error[E0433]: cannot find module or crate `platform` in this scope
   --> C:\Users\gonca\.cargo\registry\src\index.crates.io-1949cf8c6b5b557f\trash-5.4.0\src\lib.rs:106:35
    |
106 |         Self { platform_specific: platform::PlatformTrashContext::new() }
    |                                   ^^^^^^^^ use of unresolved module or unlinked crate `platform`
    |
    = help: if you wanted to use a crate named `platform`, use `cargo add platform` to add it to your `Cargo.toml`

error[E0599]: no method named `delete_all_canonicalized` found for reference `&TrashContext` in the current scope
   --> C:\Users\gonca\.cargo\registry\src\index.crates.io-1949cf8c6b5b557f\trash-5.4.0\src\lib.rs:155:14
    |
155 |         self.delete_all_canonicalized(full_paths)
    |              ^^^^^^^^^^^^^^^^^^^^^^^^ method not found in `&TrashContext`

error[E0433]: cannot find module or crate `platform` in this scope
   --> C:\Users\gonca\.cargo\registry\src\index.crates.io-1949cf8c6b5b557f\trash-5.4.0\src\lib.rs:102:24
    |
102 |     platform_specific: platform::PlatformTrashContext,
    |                        ^^^^^^^^ use of unresolved module or unlinked crate `platform`
    |
    = help: if you wanted to use a crate named `platform`, use `cargo add platform` to add it to your `Cargo.toml`

Some errors have detailed explanations: E0433, E0599.
For more information about an error, try `rustc --explain E0433`.
error: could not compile `trash` (lib) due to 3 previous errors
```

3. In the same run, `aws-lc-sys` v0.47.0 (a C cryptography library) needs a C compiler. Cargo printed `Compiling aws-lc-sys v0.47.0`, then its build step reported (first lines of that output, then the error heading Cargo printed after them (seen on a re-run with `--keep-going`; plain `cargo check` stops at the `trash` errors first), word for word; the full output repeats the two ToolNotFound lines many times):

```
   Compiling aws-lc-sys v0.47.0
warning: aws-lc-sys@0.47.0: Emitting configuration: cargo:rustc-cfg=universal
warning: aws-lc-sys@0.47.0: Building with: CC
warning: aws-lc-sys@0.47.0: Symbol Prefix: Some("aws_lc_0_47_0")
warning: aws-lc-sys@0.47.0: Target platform: 'aarch64-linux-android'
warning: aws-lc-sys@0.47.0: Compiler family detection failed due to error: ToolNotFound: failed to find tool "aarch64-linux-android-clang": program not found (see https://docs.rs/cc/latest/cc/#compile-time-requirements for help)
warning: aws-lc-sys@0.47.0: Compiler family detection failed due to error: ToolNotFound: failed to find tool "clang.exe": program not found (see https://docs.rs/cc/latest/cc/#compile-time-requirements for help)
warning: aws-lc-sys@0.47.0: Compilation of 'c11.c' failed - Err(Error { kind: ToolNotFound, message: "failed to find tool \"clang.exe\": program not found (see https://docs.rs/cc/latest/cc/#compile-time-requirements for help)" }).
error: failed to run custom build command for `aws-lc-sys v0.47.0`
```

   After fix 1 the same check stopped here, ending with:

```
error occurred in cc-rs: failed to find tool "clang.exe": program not found (see https://docs.rs/cc/latest/cc/#compile-time-requirements for help)
```

   The chain was `jsonschema` -> `reqwest` -> `rustls` -> `aws-lc-rs` -> `aws-lc-sys`. This one is a missing-NDK failure by itself, but the whole chain was unwanted, so fix 2 removed it instead of recording it as a gap.
4. After fix 2: `cargo check -p pulp-core --target aarch64-linux-android` finished with exit code 0.
5. `cargo test -p pulp-core` on Windows: all tests pass. `cargo check --workspace` on Windows: passes.
6. `cargo check -p pulp-core --tests --target aarch64-linux-android` (this also compiles the Android-only test) finished with exit code 0. So the Android-only test compiles; it has still not been run.

## Crates that need the NDK or a C compiler

- **Before the fixes:** `aws-lc-sys` (needs a C compiler; pulled in by `jsonschema`'s default features through `reqwest` and `rustls`). Also in that chain: `jni` and `rustls-platform-verifier-android`, which are Android-specific glue and compiled fine.
- **After the fixes:** none. The `cc` build helper does not appear anywhere in the Android dependency list of `pulp-core`.
- **Not checked:** the Tauri shell (`src-tauri`) for Android. Building it needs the full Android toolchain (NDK, Android SDK, Java), so it is part of Task 8, not this test.

## Decision: deleting on Android (decided 2026-12-01)

Gonçalo decided: Pulp's own project trash (`.trash`) is the safety net on Android, so anything trashed inside Pulp stays recoverable. Only permanent deletion is final, and it must always ask for confirmation first.

This matches the app as it is: both ways of deleting permanently ("Delete from trash" and "Empty trash", in the project trash and the Library trash) already ask for confirmation first. No code was changed for this decision.

Still to do before Pulp ships on Android: the confirmation wording says the item "goes to your computer's trash", which is not true on Android. That text is app wording, so it is left for the Android work.

## Code changes

- `fix(core): delete for good on Android, where the trash crate cannot build`. The `trash` crate becomes a non-Android dependency. A small helper, `remove_permanently`, deletes a file or a whole folder. Its test runs on the desktop. A second test, which runs only on an Android device, checks that `discard` really deletes.
- `fix(core): turn off jsonschema default features`. No test change was needed; the existing schema tests cover it.

## Not verified

- The Android-only test has never run, because no device was available.
- Only the `aarch64-linux-android` target was compiled. Other Android targets (32-bit ARM, x86) were not checked, and no phone or emulator of any kind has been tested.

## Waiting on Gonçalo

Decision D4: install Android Studio and use a phone or an emulator? If yes, Task 8 runs the app and this test on a device. If no, this document is the final result for Part C.

Step-by-step instructions for the phone run, if D4 is yes: [Running Pulp's open-and-save test on an Android phone](../android-phone-test.md).

<!-- SPDX-License-Identifier: MPL-2.0 -->
# Running Pulp's open-and-save test on an Android phone

This is the guide for decision D4 (Milestone 1a, Plan 4, Task 8). It is only needed if Gonçalo decides **yes** to D4. So far Pulp has only been compiled for Android, never run on a phone (see [the Android build check](specs/2026-11-30-m1a-test-android.md)).

The test answers one question: **on a real Android phone, does Pulp keep every word you type, even when the app is killed suddenly?**

Nothing in this guide changes how Pulp works on a computer.

## What you need

- A Windows PC with this repository and the usual Pulp tools (Node and Rust) already working.
- An Android phone, Android 9 or newer, and a USB cable that carries data (not a charge-only cable).
- About 15 GB of free disk space and an hour for the first set-up.

## Part 1: one-time set-up on the PC

1. **Install Android Studio** from developer.android.com/studio and open it once. Let it download the SDK it offers.
2. In Android Studio, open **Settings, then Languages & Frameworks, then Android SDK, then the SDK Tools tab**. Tick **NDK (Side by side)** and **Android SDK Platform-Tools**, then click Apply.
3. **Tell Windows where the tools are.** Open PowerShell and run these three lines once. Then close PowerShell and open a new one.

   ```powershell
   [Environment]::SetEnvironmentVariable('JAVA_HOME', 'C:\Program Files\Android\Android Studio\jbr', 'User')
   [Environment]::SetEnvironmentVariable('ANDROID_HOME', "$env:LOCALAPPDATA\Android\Sdk", 'User')
   [Environment]::SetEnvironmentVariable('NDK_HOME', (Get-ChildItem "$env:LOCALAPPDATA\Android\Sdk\ndk" | Select-Object -Last 1).FullName, 'User')
   ```

4. **Add the Rust Android targets** (one line):

   ```powershell
   rustup target add aarch64-linux-android armv7-linux-androideabi i686-linux-android x86_64-linux-android
   ```

5. Check it worked. This should print a version number:

   ```powershell
   & "$env:ANDROID_HOME\platform-tools\adb.exe" version
   ```

If any step fails, copy the error message word for word and send it on. Don't try to work around it.

## Part 2: one-time set-up on the phone

1. Open **Settings, then About phone**, and tap **Build number** seven times. The phone says you are now a developer.
2. Open **Settings, then System, then Developer options**, and turn on **USB debugging**. (The menus are named a little differently on some phones.)
3. Plug the phone into the PC. On the phone, tap **Allow** when it asks whether to trust this computer.
4. On the PC, run the command below. Your phone should be listed as `device`. If it says `unauthorized`, unlock the phone and tap Allow.

   ```powershell
   & "$env:ANDROID_HOME\platform-tools\adb.exe" devices
   ```

## Part 3: build and install Pulp on the phone

The developer first prepares a test branch. It holds the Android project files and one temporary change: on Android, Pulp keeps its Library inside its own app storage, because the "Choose folder" button may not work there yet. That change exists only on the test branch and is removed afterwards.

With the phone plugged in, in the Pulp folder on that branch:

```powershell
npm run tauri android dev
```

The first build takes a while (often 10 to 20 minutes). When it finishes, Pulp opens on the phone. Leave the PC window running during the test.

## Part 4: the test

Do the steps in order and note what you see at each one. A phone photo or screenshot of anything unexpected helps.

1. **First launch.** Does Pulp's first screen appear? Tap **Choose folder** and note what happens (a folder picker, an error, nothing).
2. **Create a Library and a project.** Make a project with any name, and open its first document.
3. **Type three sentences.** For example: "The quick brown fox. Ação e coração. 你好世界."
4. **Wait 3 seconds**, then kill Pulp: open the recent-apps screen and swipe Pulp away.
5. **Reopen Pulp** and open the same document. Is the text exactly as you typed it?
6. **The fast kill.** Type one more sentence, and kill Pulp **within 1 second** of the last key, before it has had time to save.
7. **Reopen Pulp.** Note whether any message appears, and what the document now says.
8. **Copy the Library to the PC.** The developer will give you the exact command for your build. It copies Pulp's Library folder off the phone. Open that folder in desktop Pulp and check the same document.

## What to report back

Copy this list and fill it in:

- Phone make and model, and Android version (Settings, then About phone).
- Step 1: did the first screen appear? What did **Choose folder** do?
- Step 5: was the text identical after the 3-second wait and kill? (yes / no, and what was different)
- Step 7: what did the document say after the fast kill? Did any message or report appear? (Its exact words, if so.)
- Step 8: did desktop Pulp open the copied Library without any warning? Was the text the same as on the phone?
- Anything that crashed, froze, or showed an error, with its exact words.
- The last 30 lines of the PC window if the build failed.

## Pass and fail

**Pass** means all of these hold:
- Pulp builds, installs and opens on the phone.
- After the 3-second wait and kill (step 5), the text is exactly what was typed, letter for letter.
- After the fast kill (step 7), the document is either exactly as it was before the last sentence or exactly as it was after it: never a mix, never empty, never broken. Losing that last second of typing is allowed; this test checks that saving can never damage what was already saved.
- Desktop Pulp opens the copied Library with no damaged or half-written file (step 8).
- Nothing crashes.

**Fail** means any of these:
- The text after step 5 differs from what was typed in any way.
- The document is empty, partly overwritten or unreadable after any kill.
- Desktop Pulp reports a damaged file.
- Pulp crashes or cannot be built.

**Not a failure, but report it:** "Choose folder" not working (step 1). That is expected for now. Folder access is what Milestone 5 is about, and the developer runs a separate probe for it on the same phone.

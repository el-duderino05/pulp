<!-- SPDX-License-Identifier: MPL-2.0 -->
# Experiments

Throw-away measurement harnesses that inform design decisions. The app never imports anything from this folder, and nothing here ships.

`experiments/spellcheck/` compares a JavaScript and a Rust Hunspell engine. Run `node experiments/spellcheck/fetch-dicts.mjs` first: it downloads the five LibreOffice dictionaries (pinned commit and SHA-256 hashes in `dicts.lock.json`) into the gitignored `dicts/` folder, because dictionary licences vary and are never committed. The shared word splitting, seeded corpus builder and correctness gate live in `text.ts` and `gate.ts` and are covered by `npx vitest run experiments/spellcheck`.

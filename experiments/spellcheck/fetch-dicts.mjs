// SPDX-License-Identifier: MPL-2.0
// Downloads the Hunspell dictionaries listed in dicts.lock.json into dicts/ (gitignored:
// the dictionaries are never committed because their licences vary). Exits 1 if any
// SHA-256 differs from the lock file.
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const lock = JSON.parse(await readFile(join(here, 'dicts.lock.json'), 'utf8'));
await mkdir(join(here, 'dicts'), { recursive: true });

let bad = 0;
for (const [lang, entry] of Object.entries(lock.dicts)) {
  for (const [ext, { url, sha256 }] of Object.entries(entry.files)) {
    const res = await fetch(url);
    if (!res.ok) {
      console.error(`${lang}.${ext}: HTTP ${res.status} for ${url}`);
      bad++;
      continue;
    }
    const buf = Buffer.from(await res.arrayBuffer());
    const got = createHash('sha256').update(buf).digest('hex');
    if (got !== sha256) {
      console.error(`${lang}.${ext}: SHA-256 mismatch (expected ${sha256}, got ${got})`);
      bad++;
      continue;
    }
    await writeFile(join(here, 'dicts', `${lang}.${ext}`), buf);
    console.log(`${lang}.${ext}: ok (${buf.length} bytes)`);
  }
}
process.exit(bad ? 1 : 0);

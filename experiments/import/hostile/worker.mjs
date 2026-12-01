// SPDX-License-Identifier: MPL-2.0
// Runs one importer on hostile bytes in a child process, so the test can kill it if it never returns.
import { registerHooks } from 'node:module';

// The importers use extensionless relative imports; Node needs the .ts spelled out.
registerHooks({
  resolve(spec, ctx, next) {
    try {
      return next(spec, ctx);
    } catch (e) {
      if (!/^\.\.?\//.test(spec)) throw e;
      for (const ext of ['.ts', '/index.ts']) {
        try {
          return next(spec + ext, ctx);
        } catch {}
      }
      throw e;
    }
  },
});

const { JSDOM } = await import('jsdom');
globalThis.DOMParser = new JSDOM('').window.DOMParser;
const { importOdt } = await import('../odt.ts');
const { importRtf } = await import('../rtf.ts');
const { DEFAULT_LIMITS } = await import('../limits.ts');

process.once('message', ({ kind, bytes, limits }) => {
  let out;
  try {
    const r = (kind === 'odt' ? importOdt : importRtf)(bytes, { ...DEFAULT_LIMITS, ...limits });
    out = { ok: true, blocks: r.doc.content?.length ?? 0 };
  } catch (e) {
    out = { ok: false, name: e?.name, code: e?.code, limit: e?.limit, message: String(e?.message ?? e) };
  }
  process.send(out, () => process.exit(0));
});

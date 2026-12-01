// SPDX-License-Identifier: MPL-2.0
import type { PulpDoc } from '../../src/markdown';
import type { Limits } from './limits';

export interface ReportItem {
  kind: 'table' | 'footnote' | 'image' | 'comment' | 'trackedChange' | 'textBox' | 'other';
  detail: string;
  treatment: 'degraded' | 'lost';
}

export interface ImportResult {
  doc: PulpDoc;
  report: ReportItem[];
}

export type { Limits } from './limits';
export { DEFAULT_LIMITS } from './limits';

export class ImportError extends Error {
  code: 'notAZip' | 'encrypted' | 'tooLarge' | 'malformed' | 'malformedTrackedChanges';
  /** For tooLarge: which limit was hit. */
  limit?: keyof Limits;
  constructor(code: ImportError['code'], message?: string, limit?: keyof Limits) {
    super(message ?? code);
    this.name = 'ImportError';
    this.code = code;
    this.limit = limit;
  }
}

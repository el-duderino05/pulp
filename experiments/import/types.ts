// SPDX-License-Identifier: MPL-2.0
import type { PulpDoc } from '../../src/markdown';

export interface ReportItem {
  kind: 'table' | 'footnote' | 'image' | 'comment' | 'trackedChange' | 'textBox' | 'other';
  detail: string;
  treatment: 'degraded' | 'lost';
}

export interface ImportResult {
  doc: PulpDoc;
  report: ReportItem[];
}

export class ImportError extends Error {
  code: 'notAZip' | 'encrypted' | 'tooLarge' | 'malformed';
  constructor(code: ImportError['code'], message?: string) {
    super(message ?? code);
    this.name = 'ImportError';
    this.code = code;
  }
}

export interface Limits {
  maxUncompressedBytes: number;
  maxEntries: number;
  maxDepth: number;
}

export const DEFAULT_LIMITS: Limits = { maxUncompressedBytes: 200 * 1024 * 1024, maxEntries: 10_000, maxDepth: 200 };

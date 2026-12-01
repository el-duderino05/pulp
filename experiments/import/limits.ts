// SPDX-License-Identifier: MPL-2.0
/**
 * Safety limits for the ODT and RTF importers. Every limit is here, so one file says how much a
 * hostile file can cost. Values decided 2026-12-01 (Milestone 1a, Plan 4 Part B).
 *
 * Test bench only: these importers are an experiment for the Milestone 1a import test and are not
 * wired into the app.
 */
export interface Limits {
  /** Total bytes the importer will unpack from one ODT (counted as they come out, never taken
   * from the zip's own size fields), and the largest RTF file it will read. 100 MB: the largest
   * real manuscript sample is under 1 MB, so this leaves wide room without letting one file eat memory. */
  maxUncompressedBytes: number;
  /** Largest output-to-input ratio for one zip entry. 100:1: real ODT XML compresses about 10:1;
   * a zip bomb runs at about 1000:1. */
  maxCompressionRatio: number;
  /** The ratio is checked only once an entry has produced this many bytes. 1 MB: small, very
   * repetitive XML parts can legitimately pass 100:1. */
  ratioCheckAfterBytes: number;
  /** Most entries an ODT may list. 10,000: a real ODT has a handful plus one per image. */
  maxEntries: number;
  /** Deepest XML element nesting. 256: real documents stay well under 50. */
  maxXmlDepth: number;
  /** Most XML elements in one part. 5,000,000: about ten times a very long novel. */
  maxXmlElements: number;
  /** Deepest chain of tracked deletions inside tracked deletions. 64: Writer itself never nests them. */
  maxTrackedChangeDepth: number;
  /** Deepest RTF group nesting ({ inside {). 256: Word and Writer stay under 30. */
  maxRtfGroupDepth: number;
}

export const DEFAULT_LIMITS: Limits = {
  maxUncompressedBytes: 100 * 1024 * 1024,
  maxCompressionRatio: 100,
  ratioCheckAfterBytes: 1024 * 1024,
  maxEntries: 10_000,
  maxXmlDepth: 256,
  maxXmlElements: 5_000_000,
  maxTrackedChangeDepth: 64,
  maxRtfGroupDepth: 256,
};

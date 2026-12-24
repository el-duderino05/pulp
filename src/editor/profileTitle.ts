// SPDX-License-Identifier: MPL-2.0
import type { ProfileNames } from '../app/core';

/** Full name if given, otherwise first name and surname joined by a space; '' when none. Trimmed. */
export function titleFromNames(n: ProfileNames | null): string {
  return n?.full?.trim() || [n?.first?.trim(), n?.surname?.trim()].filter(Boolean).join(' ');
}

/** The title to set after the names change, or null to leave it.
 *  Follows when current === titleFromNames(before), or titleFromNames(before) === '' and current === untitled.
 *  Never returns ''. */
export function nextTitle(current: string, before: ProfileNames | null, after: ProfileNames | null, untitled: string): string | null {
  const was = titleFromNames(before);
  const now = titleFromNames(after);
  return now && (current === was || (!was && current === untitled)) ? now : null;
}

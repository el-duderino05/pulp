// SPDX-License-Identifier: MPL-2.0
import type { LinkHost } from '../editor/links';

/** A project with nothing to link to, for tests about something else. */
export const noLinks: LinkHost = {
  find: () => null, show: () => {}, openWeb: () => {}, choices: () => [], load: async () => {}, create: async () => null,
};

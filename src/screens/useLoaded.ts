// SPDX-License-Identifier: MPL-2.0
import { useEffect, useState } from 'react';
import { friendlyMessage } from '../app/errors';

/**
 * Loads what the panel shows of the item `id`, and again whenever `version` rises. The older answer stays on screen
 * meanwhile, but never one about another item, and an answer that comes late is dropped.
 */
export function useLoaded<T>(load: (project: string, id: string) => Promise<T>, project: string, id: string, version: number) {
  const [got, setGot] = useState<{ id: string; data?: T; error?: string } | null>(null);
  useEffect(() => {
    let old = false;
    load(project, id).then(
      (data) => { if (!old) setGot({ id, data }); },
      (e) => { if (!old) setGot({ id, error: friendlyMessage(e) }); },
    );
    return () => { old = true; };
  }, [load, project, id, version]);
  return got?.id === id ? got : null;
}

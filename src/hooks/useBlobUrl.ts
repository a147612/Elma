import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../lib/db';
import { downloadFile } from '../lib/sync/sync';
import type { FileRef } from '../lib/types';

/** Object URL for a stored file; fetches it from the cloud if it is missing here. */
export function useBlobUrl(ref: FileRef | null | undefined, ownerId?: string, fetchIfMissing = false) {
  const row = useLiveQuery(() => (ref ? db.files.get(ref.id) : undefined), [ref?.id]);
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!row?.blob) {
      setUrl(null);
      return;
    }
    const u = URL.createObjectURL(row.blob);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [row]);

  useEffect(() => {
    if (fetchIfMissing && ref && ownerId && row === undefined) {
      // useLiveQuery returns undefined both while loading and when missing;
      // downloadFile de-duplicates, so an extra call is harmless.
      const t = setTimeout(() => void downloadFile(ref, ownerId).catch(() => {}), 300);
      return () => clearTimeout(t);
    }
  }, [fetchIfMissing, ref, ownerId, row]);

  return url;
}

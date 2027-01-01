import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { ArtItem, PendingUpload } from '../types';

interface ThumbRecord {
  id: string;
  dataUrl: string;
  cachedAt: number;
}

interface KidArtDB extends DBSchema {
  items: {
    key: string;
    value: ArtItem;
  };
  thumbs: {
    key: string;
    value: ThumbRecord;
  };
  queue: {
    key: string;
    value: PendingUpload;
  };
}

const DB_NAME = 'kid-art-archive-v1';
const DB_VERSION = 1;

let dbPromise: Promise<IDBPDatabase<KidArtDB>> | null = null;

function getDB(): Promise<IDBPDatabase<KidArtDB>> {
  if (!dbPromise) {
    dbPromise = openDB<KidArtDB>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('items')) {
          db.createObjectStore('items', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('thumbs')) {
          db.createObjectStore('thumbs', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('queue')) {
          db.createObjectStore('queue', { keyPath: 'id' });
        }
      },
    });
  }
  return dbPromise;
}

/* ----------------------------- Art Items Store ---------------------------- */

export async function getAllCachedItems(): Promise<ArtItem[]> {
  const db = await getDB();
  return db.getAll('items');
}

export async function putCachedItem(item: ArtItem): Promise<void> {
  const db = await getDB();
  await db.put('items', item);
}

export async function deleteCachedItem(id: string): Promise<void> {
  const db = await getDB();
  const tx = db.transaction(['items', 'thumbs', 'queue'], 'readwrite');
  await Promise.all([
    tx.objectStore('items').delete(id),
    tx.objectStore('thumbs').delete(id),
    tx.objectStore('queue').delete(id),
    tx.done,
  ]);
}

/**
 * Replaces synced items with the server list while preserving any local
 * optimistic items that are still waiting in the upload queue.
 */
export async function mergeServerItems(serverItems: ArtItem[]): Promise<ArtItem[]> {
  const db = await getDB();
  const queueItems = await db.getAll('queue');
  const pendingIds = new Set(queueItems.map((q) => q.id));
  const serverIds = new Set(serverItems.map((item) => item.id));

  const tx = db.transaction('items', 'readwrite');
  const store = tx.objectStore('items');
  const existing = await store.getAll();

  // Remove items that no longer exist on server and aren't pending locally
  for (const item of existing) {
    if (!serverIds.has(item.id) && !pendingIds.has(item.id)) {
      await store.delete(item.id);
    }
  }

  for (const item of serverItems) {
    await store.put({ ...item, pending: false });
  }

  // Ensure pending items stay represented in the items store
  for (const q of queueItems) {
    if (!serverIds.has(q.id)) {
      await store.put({
        id: q.id,
        kid: q.kid,
        box: q.box,
        date: q.date,
        title: q.title,
        dominantHex: q.dominantHex,
        hue: q.hue,
        saturation: q.saturation,
        lightness: q.lightness,
        fileId: '',
        thumbId: '',
        fileName: '',
        createdAt: q.createdAt,
        pending: true,
      });
    }
  }

  await tx.done;
  return db.getAll('items');
}

/* ----------------------------- Thumbs Cache ------------------------------- */

export async function getAllCachedThumbs(): Promise<Record<string, string>> {
  const db = await getDB();
  const records = await db.getAll('thumbs');
  const map: Record<string, string> = {};
  for (const rec of records) {
    map[rec.id] = rec.dataUrl;
  }
  return map;
}

export async function getCachedThumb(id: string): Promise<string | undefined> {
  const db = await getDB();
  const rec = await db.get('thumbs', id);
  return rec?.dataUrl;
}

export async function putCachedThumb(id: string, dataUrl: string): Promise<void> {
  const db = await getDB();
  await db.put('thumbs', { id, dataUrl, cachedAt: Date.now() });
}

export async function putCachedThumbsBatch(thumbs: Record<string, string>): Promise<void> {
  const entries = Object.entries(thumbs);
  if (entries.length === 0) return;
  const db = await getDB();
  const tx = db.transaction('thumbs', 'readwrite');
  const now = Date.now();
  for (const [id, dataUrl] of entries) {
    await tx.store.put({ id, dataUrl, cachedAt: now });
  }
  await tx.done;
}

/* ----------------------------- Upload Queue ------------------------------- */

export async function enqueueOptimisticArt(upload: PendingUpload): Promise<ArtItem> {
  const db = await getDB();
  const optimisticItem: ArtItem = {
    id: upload.id,
    kid: upload.kid,
    box: upload.box,
    date: upload.date,
    title: upload.title,
    dominantHex: upload.dominantHex,
    hue: upload.hue,
    saturation: upload.saturation,
    lightness: upload.lightness,
    fileId: '',
    thumbId: '',
    fileName: '',
    createdAt: upload.createdAt,
    pending: true,
  };

  const tx = db.transaction(['items', 'thumbs', 'queue'], 'readwrite');
  await Promise.all([
    tx.objectStore('items').put(optimisticItem),
    tx.objectStore('thumbs').put({
      id: upload.id,
      dataUrl: upload.thumbDataUrl,
      cachedAt: Date.now(),
    }),
    tx.objectStore('queue').put(upload),
    tx.done,
  ]);

  return optimisticItem;
}

export async function getAllQueuedUploads(): Promise<PendingUpload[]> {
  const db = await getDB();
  const all = await db.getAll('queue');
  all.sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1));
  return all;
}

export async function getQueuedUpload(id: string): Promise<PendingUpload | undefined> {
  const db = await getDB();
  return db.get('queue', id);
}

export async function updateQueuedUpload(upload: PendingUpload): Promise<void> {
  const db = await getDB();
  await db.put('queue', upload);
}

export async function markUploadComplete(
  id: string,
  result: { fileId: string; thumbId: string; fileName?: string; createdAt?: string }
): Promise<ArtItem | null> {
  const db = await getDB();
  const tx = db.transaction(['items', 'queue'], 'readwrite');
  const existing = await tx.objectStore('items').get(id);
  await tx.objectStore('queue').delete(id);

  let updated: ArtItem | null = null;
  if (existing) {
    updated = {
      ...existing,
      fileId: result.fileId,
      thumbId: result.thumbId,
      fileName: result.fileName || existing.fileName,
      createdAt: result.createdAt || existing.createdAt,
      pending: false,
    };
    await tx.objectStore('items').put(updated);
  }
  await tx.done;
  return updated;
}

export async function updatePendingUploadMeta(
  id: string,
  patch: { kid?: string; box?: string; date?: string; title?: string }
): Promise<void> {
  const db = await getDB();
  const tx = db.transaction(['items', 'queue'], 'readwrite');
  const item = await tx.objectStore('items').get(id);
  if (item) {
    await tx.objectStore('items').put({
      ...item,
      kid: patch.kid ?? item.kid,
      box: patch.box ?? item.box,
      date: patch.date ?? item.date,
      title: patch.title ?? item.title,
    });
  }
  const queued = await tx.objectStore('queue').get(id);
  if (queued) {
    await tx.objectStore('queue').put({
      ...queued,
      kid: patch.kid ?? queued.kid,
      box: patch.box ?? queued.box,
      date: patch.date ?? queued.date,
      title: patch.title ?? queued.title,
    });
  }
  await tx.done;
}

export async function bulkUpdateItemsBox(
  ids: string[],
  box: string
): Promise<{ syncedIds: string[]; pendingIds: string[]; previousBoxes: Record<string, string> }> {
  const db = await getDB();
  const tx = db.transaction(['items', 'queue'], 'readwrite');
  const itemStore = tx.objectStore('items');
  const queueStore = tx.objectStore('queue');

  const syncedIds: string[] = [];
  const pendingIds: string[] = [];
  const previousBoxes: Record<string, string> = {};

  for (const id of ids) {
    const item = await itemStore.get(id);
    if (item) {
      previousBoxes[id] = item.box;
      await itemStore.put({ ...item, box });
    }
    const queued = await queueStore.get(id);
    if (queued) {
      await queueStore.put({ ...queued, box });
      pendingIds.push(id);
    } else if (item && !item.pending && item.fileId) {
      syncedIds.push(id);
    }
  }

  await tx.done;
  return { syncedIds, pendingIds, previousBoxes };
}

export async function restoreItemsBoxSnapshot(
  previousBoxes: Record<string, string>
): Promise<void> {
  const entries = Object.entries(previousBoxes);
  if (entries.length === 0) return;
  const db = await getDB();
  const tx = db.transaction('items', 'readwrite');
  for (const [id, box] of entries) {
    const item = await tx.store.get(id);
    if (item) {
      await tx.store.put({ ...item, box });
    }
  }
  await tx.done;
}

export async function updatePendingUploadImages(
  id: string,
  fullBlob: Blob,
  thumbDataUrl: string
): Promise<boolean> {
  const db = await getDB();
  const tx = db.transaction(['queue', 'thumbs'], 'readwrite');
  await tx.objectStore('thumbs').put({
    id,
    dataUrl: thumbDataUrl,
    cachedAt: Date.now(),
  });
  const queued = await tx.objectStore('queue').get(id);
  let updatedQueue = false;
  if (queued) {
    await tx.objectStore('queue').put({
      ...queued,
      fullBlob,
      thumbDataUrl,
    });
    updatedQueue = true;
  }
  await tx.done;
  return updatedQueue;
}

export async function updateSyncedItemImageIds(
  id: string,
  fileId: string,
  thumbId: string,
  thumbDataUrl: string
): Promise<ArtItem | null> {
  const db = await getDB();
  const tx = db.transaction(['items', 'thumbs'], 'readwrite');
  await tx.objectStore('thumbs').put({
    id,
    dataUrl: thumbDataUrl,
    cachedAt: Date.now(),
  });
  const existing = await tx.objectStore('items').get(id);
  let updated: ArtItem | null = null;
  if (existing) {
    updated = {
      ...existing,
      fileId,
      thumbId,
      pending: false,
    };
    await tx.objectStore('items').put(updated);
  }
  await tx.done;
  return updated;
}

export async function clearThumbCache(): Promise<void> {
  const db = await getDB();
  await db.clear('thumbs');
}

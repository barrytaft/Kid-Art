import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CaptureView } from './components/CaptureView';
import { GalleryView } from './components/GalleryView';
import { Lightbox } from './components/Lightbox';
import { SettingsModal } from './components/SettingsModal';
import { SetupModal } from './components/SetupModal';
import { apiGetThumbs, apiList } from './lib/api';
import {
  getAllCachedItems,
  getAllCachedThumbs,
  mergeServerItems,
  putCachedThumbsBatch,
} from './lib/db';
import { isConfigured, loadConfig, saveConfig } from './lib/storage';
import { syncEngine } from './lib/sync';
import type { AppConfig, ArtItem, SyncState } from './types';

type Route = 'gallery' | 'capture';

function readHashRoute(): Route {
  const hash = window.location.hash.replace(/^#/, '');
  return hash.startsWith('/capture') || hash === 'capture' ? 'capture' : 'gallery';
}

function sortNewestFirst(items: ArtItem[]): ArtItem[] {
  return [...items].sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? 1 : -1;
    if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? 1 : -1;
    return 0;
  });
}

const THUMB_BATCH_SIZE = 10;

export function App() {
  const [config, setConfig] = useState<AppConfig>(() => loadConfig());
  const [route, setRoute] = useState<Route>(() => readHashRoute());
  const [items, setItems] = useState<ArtItem[]>([]);
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const [syncState, setSyncState] = useState<SyncState>(() => syncEngine.getState());
  const [loadingList, setLoadingList] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const hydratedRef = useRef(false);
  const thumbsRef = useRef<Record<string, string>>({});
  const inflightThumbIdsRef = useRef<Set<string>>(new Set());
  const thumbWorkerRunningRef = useRef(false);

  useEffect(() => {
    thumbsRef.current = thumbs;
  }, [thumbs]);

  // Sync route with location.hash so PWA shortcut "./#/capture" opens Capture Mode directly
  useEffect(() => {
    const onHashChange = () => setRoute(readHashRoute());
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const navigate = useCallback((target: Route) => {
    const nextHash = target === 'capture' ? '#/capture' : '#/';
    if (window.location.hash !== nextHash) {
      window.location.hash = nextHash;
    }
    setRoute(target);
  }, []);

  // Hydrate items & permanent thumbnail cache immediately from IndexedDB
  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const [cachedItems, cachedThumbs] = await Promise.all([
          getAllCachedItems(),
          getAllCachedThumbs(),
        ]);
        if (!active) return;
        setItems(sortNewestFirst(cachedItems));
        setThumbs(cachedThumbs);
        thumbsRef.current = cachedThumbs;
        hydratedRef.current = true;
      } catch {
        hydratedRef.current = true;
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  // Connect background upload sync engine
  useEffect(() => {
    syncEngine.setConfig(config);
  }, [config]);

  useEffect(() => {
    const unsubState = syncEngine.subscribe(setSyncState);
    const unsubItem = syncEngine.onItemSynced((syncedItem) => {
      setItems((prev) =>
        sortNewestFirst(
          prev.some((i) => i.id === syncedItem.id)
            ? prev.map((i) => (i.id === syncedItem.id ? syncedItem : i))
            : [syncedItem, ...prev]
        )
      );
    });
    return () => {
      unsubState();
      unsubItem();
    };
  }, []);

  // Background thumbnail hydration in batches of 10, cached permanently in IndexedDB
  const hydrateMissingThumbs = useCallback(
    async (targetItems: ArtItem[], activeConfig: AppConfig) => {
      if (!isConfigured(activeConfig)) return;
      if (thumbWorkerRunningRef.current) return;

      thumbWorkerRunningRef.current = true;
      try {
        while (true) {
          const missingIds = targetItems
            .filter(
              (item) =>
                !item.pending &&
                item.id &&
                !thumbsRef.current[item.id] &&
                !inflightThumbIdsRef.current.has(item.id)
            )
            .slice(0, THUMB_BATCH_SIZE)
            .map((item) => item.id);

          if (missingIds.length === 0) break;

          missingIds.forEach((id) => inflightThumbIdsRef.current.add(id));
          try {
            const fetched = await apiGetThumbs(activeConfig, missingIds);
            const count = Object.keys(fetched).length;
            if (count > 0) {
              await putCachedThumbsBatch(fetched);
              setThumbs((prev) => {
                const next = { ...prev, ...fetched };
                thumbsRef.current = next;
                return next;
              });
            }
            // Mark returned or missing IDs as attempted for this session so we don't spin infinitely
            const missingOnServer = missingIds.filter((id) => !fetched[id]);
            if (missingOnServer.length === missingIds.length) {
              break;
            }
          } catch {
            // Network failure — allow retry on next refresh
            missingIds.forEach((id) => inflightThumbIdsRef.current.delete(id));
            break;
          }
        }
      } finally {
        thumbWorkerRunningRef.current = false;
      }
    },
    []
  );

  const refreshFromServer = useCallback(
    async (activeConfig: AppConfig = config) => {
      if (!isConfigured(activeConfig)) return;
      setLoadingList(true);
      setListError(null);
      try {
        const serverItems = await apiList(activeConfig);
        const merged = sortNewestFirst(await mergeServerItems(serverItems));
        setItems(merged);
        void hydrateMissingThumbs(merged, activeConfig);
      } catch (err) {
        setListError(
          err instanceof Error ? err.message : 'Failed to load archive from Google Drive.'
        );
      } finally {
        setLoadingList(false);
      }
    },
    [config, hydrateMissingThumbs]
  );

  // Initial server fetch once configured
  useEffect(() => {
    if (isConfigured(config)) {
      void refreshFromServer(config);
    }
  }, [config.apiUrl, config.passcode, refreshFromServer]);

  // Also trigger missing thumb hydration whenever items or cache clears
  useEffect(() => {
    if (isConfigured(config) && items.length > 0 && hydratedRef.current) {
      void hydrateMissingThumbs(items, config);
    }
  }, [items, config, hydrateMissingThumbs]);

  const handleSaveConfig = useCallback((next: AppConfig) => {
    saveConfig(next);
    setConfig(next);
  }, []);

  const handleToggleMlDetector = useCallback((useMl: boolean) => {
    setConfig((prev) => {
      const next = { ...prev, useMlDetector: useMl };
      saveConfig(next);
      return next;
    });
  }, []);

  const handleOptimisticItemAdded = useCallback(
    (item: ArtItem, thumbDataUrl: string) => {
      setThumbs((prev) => {
        const next = { ...prev, [item.id]: thumbDataUrl };
        thumbsRef.current = next;
        return next;
      });
      setItems((prev) => sortNewestFirst([item, ...prev.filter((i) => i.id !== item.id)]));
    },
    []
  );

  const handleItemUpdated = useCallback((updated: ArtItem) => {
    setItems((prev) =>
      sortNewestFirst(prev.map((item) => (item.id === updated.id ? updated : item)))
    );
  }, []);

  const handleItemDeleted = useCallback((id: string) => {
    setItems((prev) => prev.filter((item) => item.id !== id));
    setThumbs((prev) => {
      const next = { ...prev };
      delete next[id];
      thumbsRef.current = next;
      return next;
    });
    setSelectedItemId((cur) => (cur === id ? null : cur));
  }, []);

  const handleThumbCacheCleared = useCallback(() => {
    inflightThumbIdsRef.current.clear();
    thumbsRef.current = {};
    setThumbs({});
    void hydrateMissingThumbs(items, config);
  }, [config, hydrateMissingThumbs, items]);

  const existingBoxes = useMemo(() => {
    const set = new Set<string>();
    for (const item of items) {
      if (item.box) set.add(item.box);
    }
    return Array.from(set).sort((a, b) =>
      a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })
    );
  }, [items]);

  const selectedItem = useMemo(
    () => (selectedItemId ? items.find((i) => i.id === selectedItemId) ?? null : null),
    [items, selectedItemId]
  );

  const configured = isConfigured(config);

  return (
    <>
      {route === 'capture' ? (
        <CaptureView
          config={config}
          syncState={syncState}
          existingBoxes={existingBoxes}
          onBack={() => navigate('gallery')}
          onRetrySync={() => void syncEngine.retryNow()}
          onToggleMlDetector={handleToggleMlDetector}
          onOptimisticItemAdded={handleOptimisticItemAdded}
        />
      ) : (
        <GalleryView
          items={items}
          thumbs={thumbs}
          config={config}
          syncState={syncState}
          loadingList={loadingList}
          listError={listError}
          onRefresh={() => void refreshFromServer()}
          onRetrySync={() => void syncEngine.retryNow()}
          onOpenSettings={() => setSettingsOpen(true)}
          onOpenCapture={() => navigate('capture')}
          onSelectItem={(item) => setSelectedItemId(item.id)}
        />
      )}

      {selectedItem && (
        <Lightbox
          item={selectedItem}
          items={items}
          thumbUrl={thumbs[selectedItem.id]}
          config={config}
          existingBoxes={existingBoxes}
          onClose={() => setSelectedItemId(null)}
          onSelect={(item) => setSelectedItemId(item.id)}
          onUpdated={handleItemUpdated}
          onDeleted={handleItemDeleted}
        />
      )}

      {settingsOpen && (
        <SettingsModal
          config={config}
          onSave={handleSaveConfig}
          onClose={() => setSettingsOpen(false)}
          onThumbCacheCleared={handleThumbCacheCleared}
        />
      )}

      {!configured && (
        <SetupModal initialConfig={config} onComplete={handleSaveConfig} />
      )}
    </>
  );
}

export default App;

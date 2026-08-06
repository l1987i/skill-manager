import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import type { InventoryResponse } from '../shared/types.js';
import { ApiError, createBrowserApi, type SkillManagerApi } from './api.js';
import { Sidebar } from './components/Sidebar.js';
import { SkillGrid } from './components/SkillGrid.js';
import { SkillList } from './components/SkillList.js';
import { Toolbar } from './components/Toolbar.js';
import {
  DEFAULT_PREFERENCES,
  deriveFacetCounts,
  filterSkills,
  loadPreferences,
  savePreferences,
  type InventoryPreferences,
} from './inventory.js';

export interface AppProps {
  api?: SkillManagerApi;
}

const initialPreferences = (): InventoryPreferences => {
  if (typeof window === 'undefined') return structuredClone(DEFAULT_PREFERENCES);
  return loadPreferences(window.localStorage);
};

export const App = ({ api }: AppProps) => {
  const managerApi = useMemo(() => api ?? createBrowserApi(document), [api]);
  const [inventory, setInventory] = useState<InventoryResponse | null>(null);
  const [preferences, setPreferences] = useState(initialPreferences);
  const [query, setQuery] = useState('');
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'error'>(
    'loading',
  );
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState('');
  const [scanMessage, setScanMessage] = useState('');
  const apiGeneration = useRef(0);
  const activeScan = useRef<number | null>(null);
  const nextScanId = useRef(0);

  const acceptInventory = useCallback((next: InventoryResponse): void => {
    setInventory(next);
    setPreferences((current) => {
      if (current.collection.kind !== 'category') {
        return current;
      }
      const categoryId = current.collection.categoryId;
      if (next.categories.some(({ id }) => id === categoryId)) return current;
      return { ...current, collection: { kind: 'all' } };
    });
  }, []);

  const loadInventory = useCallback(async () => {
    const generation = apiGeneration.current;
    setLoadState('loading');
    try {
      const next = await managerApi.getInventory();
      if (apiGeneration.current !== generation) return;
      acceptInventory(next);
      setLoadState('ready');
    } catch {
      if (apiGeneration.current !== generation) return;
      setLoadState('error');
    }
  }, [acceptInventory, managerApi]);

  useEffect(() => {
    const generation = apiGeneration.current + 1;
    apiGeneration.current = generation;
    activeScan.current = null;
    setScanning(false);
    setScanError('');
    setScanMessage('');
    setLoadState('loading');
    void managerApi.getInventory().then(
      (next) => {
        if (apiGeneration.current !== generation) return;
        acceptInventory(next);
        setLoadState('ready');
      },
      () => {
        if (apiGeneration.current === generation) setLoadState('error');
      },
    );
    return () => {
      if (apiGeneration.current === generation) {
        apiGeneration.current += 1;
      }
    };
  }, [acceptInventory, managerApi]);

  useEffect(() => {
    savePreferences(window.localStorage, preferences);
  }, [preferences]);

  const categoryNames = useMemo(
    () =>
      Object.fromEntries(
        (inventory?.categories ?? []).map(({ id, name }) => [id, name]),
      ),
    [inventory],
  );
  const visibleSkills = useMemo(
    () =>
      filterSkills(inventory?.skills ?? [], {
        query,
        sources: preferences.sources,
        health: preferences.health,
        collection: preferences.collection,
        categoryNames,
      }),
    [categoryNames, inventory, preferences, query],
  );

  const toggleSource = (source: (typeof preferences.sources)[number]): void => {
    setPreferences((current) => ({
      ...current,
      sources: current.sources.includes(source)
        ? current.sources.filter((item) => item !== source)
        : [...current.sources, source],
    }));
  };

  const toggleHealth = (health: (typeof preferences.health)[number]): void => {
    setPreferences((current) => ({
      ...current,
      health: current.health.includes(health)
        ? current.health.filter((item) => item !== health)
        : [...current.health, health],
    }));
  };

  const rescan = async (): Promise<void> => {
    if (activeScan.current !== null) return;
    const generation = apiGeneration.current;
    const scanId = nextScanId.current + 1;
    nextScanId.current = scanId;
    activeScan.current = scanId;
    setScanning(true);
    setScanError('');
    setScanMessage('');
    try {
      const next = await managerApi.rescan();
      if (
        apiGeneration.current !== generation ||
        activeScan.current !== scanId
      ) {
        return;
      }
      acceptInventory(next);
      setScanMessage(`扫描完成，共 ${next.skills.length} 个技能`);
    } catch (error) {
      if (
        apiGeneration.current !== generation ||
        activeScan.current !== scanId
      ) {
        return;
      }
      if (error instanceof ApiError && error.retainedInventory !== undefined) {
        acceptInventory(error.retainedInventory);
      }
      setScanError(
        error instanceof ApiError
          ? `重新扫描失败：${error.message}`
          : '重新扫描失败，已保留当前技能清单。',
      );
    } finally {
      if (
        apiGeneration.current === generation &&
        activeScan.current === scanId
      ) {
        activeScan.current = null;
        setScanning(false);
      }
    }
  };

  if (loadState === 'loading' && inventory === null) {
    return (
      <main className="state-page" aria-busy="true">
        <h1>技能管理器</h1>
        <p aria-live="polite">正在载入技能…</p>
      </main>
    );
  }

  if (loadState === 'error' && inventory === null) {
    return (
      <main className="state-page">
        <h1>技能管理器</h1>
        <div role="alert">
          <h2>无法载入技能清单</h2>
          <p>请确认本地服务正在运行后重试。</p>
        </div>
        <button type="button" onClick={() => void loadInventory()}>
          重试
        </button>
      </main>
    );
  }

  if (inventory === null) return null;
  const counts = deriveFacetCounts(inventory.skills, inventory.categories, {
    query,
    sources: preferences.sources,
    health: preferences.health,
    collection: preferences.collection,
    categoryNames,
  });
  const warningEntryCount =
    inventory.scan.warnings.length +
    inventory.scan.roots.reduce(
      (total, root) => total + root.warnings.length,
      0,
    );
  const visibleWarnings = [
    ...inventory.scan.warnings,
    ...inventory.scan.roots.flatMap((root) => root.warnings),
  ].filter((warning, index, all) => all.indexOf(warning) === index);

  return (
    <main className="manager-shell">
      <header className="app-header">
        <h1>技能管理器</h1>
        <p className="scan-summary">
          {inventory.scan.roots.length} 个来源 · {inventory.skills.length} 个技能 ·{' '}
          {warningEntryCount} 个警告
        </p>
      </header>
      <div className="app-shell">
        <Sidebar
          categories={inventory.categories}
          counts={counts}
          collection={preferences.collection}
          onCollectionChange={(collection) =>
            setPreferences((current) => ({ ...current, collection }))
          }
          sources={preferences.sources}
          onSourceToggle={toggleSource}
          health={preferences.health}
          onHealthToggle={toggleHealth}
        />
        <section className="inventory-pane" aria-label="技能清单">
          <Toolbar
            query={query}
            onQueryChange={setQuery}
            view={preferences.view}
            onViewChange={(view) =>
              setPreferences((current) => ({ ...current, view }))
            }
            sources={preferences.sources}
            onSourcesChange={(sources) =>
              setPreferences((current) => ({ ...current, sources }))
            }
            health={preferences.health}
            onHealthChange={(health) =>
              setPreferences((current) => ({ ...current, health }))
            }
            scanning={scanning}
            onRescan={() => void rescan()}
          />
          {visibleWarnings.length > 0 && (
            <div className="root-warnings">
              {visibleWarnings.map((warning) => (
                <p key={warning}>{warning}</p>
              ))}
            </div>
          )}
          {scanError.length > 0 && <p role="alert">{scanError}</p>}
          {scanMessage.length > 0 && <p aria-live="polite">{scanMessage}</p>}
          {inventory.skills.length === 0 ? (
            <div className="empty-state">
              <h2>尚未发现技能</h2>
              <p>检查技能目录后重新扫描。</p>
            </div>
          ) : visibleSkills.length === 0 ? (
            <div className="empty-state">
              <h2>没有符合条件的技能</h2>
            </div>
          ) : preferences.view === 'grid' ? (
            <SkillGrid skills={visibleSkills} />
          ) : (
            <SkillList skills={visibleSkills} />
          )}
        </section>
      </div>
    </main>
  );
};

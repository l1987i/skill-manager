import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, FolderCog, Info } from 'lucide-react';

import type {
  InventoryResponse,
  ScanSnapshot,
  UpdateSkillStateRequest,
} from '../shared/types.js';
import { ApiError, createBrowserApi, type SkillManagerApi } from './api.js';
import { CategoryDialog } from './components/CategoryDialog.js';
import { DetailPanel } from './components/DetailPanel.js';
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

const NARROW_DETAIL_QUERY = '(max-width: 949px)';
const ESCAPED_LINK_WARNING =
  /: symlink resolves outside the configured root; skipped escaped link\.$/;

interface ScanNoticeSummary {
  escapedLinkCount: number;
  messages: string[];
  total: number;
}

const summarizeScanNotices = (scan: ScanSnapshot): ScanNoticeSummary => {
  const rootWarnings = scan.roots.flatMap((root) =>
    root.warnings.map((warning) => ({ root, warning })),
  );
  const mirroredWarnings = new Set(
    rootWarnings.map(
      ({ root, warning }) =>
        `${root.kind} root ${root.root}: ${warning}`,
    ),
  );
  const uniqueWarnings = [
    ...scan.warnings.filter((warning) => !mirroredWarnings.has(warning)),
    ...rootWarnings.map(({ warning }) => warning),
  ].filter((warning, index, all) => all.indexOf(warning) === index);
  const escapedLinkCount = uniqueWarnings.filter((warning) =>
    ESCAPED_LINK_WARNING.test(warning),
  ).length;
  return {
    escapedLinkCount,
    messages: uniqueWarnings.filter(
      (warning) => !ESCAPED_LINK_WARNING.test(warning),
    ),
    total: uniqueWarnings.length,
  };
};

const useNarrowDetail = (): boolean => {
  const [narrow, setNarrow] = useState(
    () =>
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia(NARROW_DETAIL_QUERY).matches,
  );
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const media = window.matchMedia(NARROW_DETAIL_QUERY);
    const update = (): void => setNarrow(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  return narrow;
};

export const App = ({ api }: AppProps) => {
  const managerApi = useMemo(() => api ?? createBrowserApi(document), [api]);
  const narrowDetail = useNarrowDetail();
  const [inventory, setInventory] = useState<InventoryResponse | null>(null);
  const [preferences, setPreferences] = useState(initialPreferences);
  const [query, setQuery] = useState('');
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'error'>(
    'loading',
  );
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState('');
  const [scanMessage, setScanMessage] = useState('');
  const [selectedSkillId, setSelectedSkillId] = useState<string | null>(null);
  const [detailDirty, setDetailDirty] = useState(false);
  const [detailError, setDetailError] = useState<{
    skillId: string;
    message: string;
  } | null>(null);
  const [favoritePendingId, setFavoritePendingId] = useState<string | null>(null);
  const [savePendingId, setSavePendingId] = useState<string | null>(null);
  const [categoryDialogOpen, setCategoryDialogOpen] = useState(false);
  const [categoryBusy, setCategoryBusy] = useState(false);
  const [categoryError, setCategoryError] = useState('');
  const [scanNoticesOpen, setScanNoticesOpen] = useState(false);
  const apiGeneration = useRef(0);
  const activeScan = useRef<number | null>(null);
  const nextScanId = useRef(0);
  const nextMutationId = useRef(0);
  const activeFavorite = useRef<number | null>(null);
  const activeSave = useRef<number | null>(null);
  const activeCategoryMutation = useRef<number | null>(null);
  const categoryRevision = useRef(0);
  const categoryOpener = useRef<HTMLButtonElement>(null);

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
    activeFavorite.current = null;
    activeSave.current = null;
    activeCategoryMutation.current = null;
    setScanning(false);
    setScanError('');
    setScanMessage('');
    setSelectedSkillId(null);
    setDetailDirty(false);
    setDetailError(null);
    setFavoritePendingId(null);
    setSavePendingId(null);
    setCategoryDialogOpen(false);
    setCategoryBusy(false);
    setCategoryError('');
    setScanNoticesOpen(false);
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
  const selectedSkill =
    inventory?.skills.find(({ id }) => id === selectedSkillId) ?? null;
  const skillMutationPending =
    favoritePendingId !== null || savePendingId !== null;
  const rescanBlockedReason = categoryBusy
    ? '请等待分类修改完成后再扫描'
    : skillMutationPending
      ? '请等待当前技能修改完成后再扫描'
      : detailDirty
        ? '请先保存或取消当前修改后再扫描'
        : categoryDialogOpen
          ? '请完成或关闭分类管理后再扫描'
          : '';

  const patchSkill = useCallback(
    (skillId: string, patch: UpdateSkillStateRequest): void => {
      setInventory((current) => {
        if (current === null) return current;
        const update = (skill: (typeof current.skills)[number]) =>
          skill.id === skillId ? { ...skill, ...patch } : skill;
        return {
          ...current,
          skills: current.skills.map(update),
          scan: { ...current.scan, skills: current.scan.skills.map(update) },
        };
      });
    },
    [],
  );

  const focusSkill = (skillId: string): void => {
    window.setTimeout(() => {
      [
        ...document.querySelectorAll<HTMLElement>('[data-skill-id]'),
      ]
        .find((element) => element.dataset.skillId === skillId)
        ?.focus();
    }, 0);
  };

  const closeDetail = (): void => {
    if (
      detailDirty &&
      !window.confirm('未保存的更改将丢失，继续吗？')
    ) {
      return;
    }
    const previous = selectedSkillId;
    setSelectedSkillId(null);
    setDetailDirty(false);
    setDetailError(null);
    if (previous !== null) focusSkill(previous);
  };

  const selectSkill = (skillId: string): void => {
    if (
      detailDirty &&
      selectedSkillId !== skillId &&
      !window.confirm('未保存的更改将丢失，继续吗？')
    ) {
      return;
    }
    setDetailError(null);
    setSelectedSkillId(skillId);
  };

  const toggleFavorite = async (): Promise<void> => {
    if (
      selectedSkill === null ||
      activeFavorite.current !== null ||
      scanning ||
      categoryDialogOpen ||
      activeCategoryMutation.current !== null
    ) {
      return;
    }
    const generation = apiGeneration.current;
    const mutationId = nextMutationId.current + 1;
    nextMutationId.current = mutationId;
    activeFavorite.current = mutationId;
    const skillId = selectedSkill.id;
    const previous = selectedSkill.favorite;
    const favorite = !previous;
    setFavoritePendingId(skillId);
    setDetailError(null);
    patchSkill(skillId, { favorite });
    try {
      const result = await managerApi.updateSkill(skillId, { favorite });
      if (
        apiGeneration.current !== generation ||
        activeFavorite.current !== mutationId
      ) {
        return;
      }
      patchSkill(skillId, { favorite: result.skill.favorite });
    } catch (error) {
      if (
        apiGeneration.current !== generation ||
        activeFavorite.current !== mutationId
      ) {
        return;
      }
      patchSkill(skillId, { favorite: previous });
      setDetailError({
        skillId,
        message: `收藏保存失败：${
          error instanceof ApiError ? error.message : '请稍后重试。'
        }`,
      });
    } finally {
      if (
        apiGeneration.current === generation &&
        activeFavorite.current === mutationId
      ) {
        activeFavorite.current = null;
        setFavoritePendingId(null);
      }
    }
  };

  const saveSkill = async (
    patch: UpdateSkillStateRequest,
  ): Promise<boolean> => {
    if (
      selectedSkill === null ||
      activeSave.current !== null ||
      scanning ||
      categoryDialogOpen ||
      activeCategoryMutation.current !== null
    ) {
      return false;
    }
    const generation = apiGeneration.current;
    const initialCategoryRevision = categoryRevision.current;
    const mutationId = nextMutationId.current + 1;
    nextMutationId.current = mutationId;
    activeSave.current = mutationId;
    const skillId = selectedSkill.id;
    setSavePendingId(skillId);
    setDetailError(null);
    try {
      const result = await managerApi.updateSkill(skillId, patch);
      if (
        apiGeneration.current !== generation ||
        activeSave.current !== mutationId ||
        categoryRevision.current !== initialCategoryRevision
      ) {
        return false;
      }
      patchSkill(skillId, {
        categoryId: result.skill.categoryId,
        note: result.skill.note,
      });
      return true;
    } catch (error) {
      if (
        apiGeneration.current === generation &&
        activeSave.current === mutationId &&
        categoryRevision.current === initialCategoryRevision
      ) {
        setDetailError({
          skillId,
          message: `保存失败：${
            error instanceof ApiError ? error.message : '请稍后重试。'
          }`,
        });
      }
      return false;
    } finally {
      if (
        apiGeneration.current === generation &&
        activeSave.current === mutationId
      ) {
        activeSave.current = null;
        setSavePendingId(null);
      }
    }
  };

  const runCategoryMutation = async <T,>(
    request: () => Promise<T>,
    apply: (result: T) => void,
  ): Promise<boolean> => {
    if (activeCategoryMutation.current !== null || scanning) return false;
    const generation = apiGeneration.current;
    const mutationId = nextMutationId.current + 1;
    nextMutationId.current = mutationId;
    activeCategoryMutation.current = mutationId;
    setCategoryBusy(true);
    setCategoryError('');
    try {
      const result = await request();
      if (
        apiGeneration.current !== generation ||
        activeCategoryMutation.current !== mutationId
      ) {
        return false;
      }
      categoryRevision.current += 1;
      apply(result);
      return true;
    } catch (error) {
      if (
        apiGeneration.current === generation &&
        activeCategoryMutation.current === mutationId
      ) {
        setCategoryError(
          error instanceof ApiError ? error.message : '操作失败，请稍后重试。',
        );
      }
      return false;
    } finally {
      if (
        apiGeneration.current === generation &&
        activeCategoryMutation.current === mutationId
      ) {
        activeCategoryMutation.current = null;
        setCategoryBusy(false);
      }
    }
  };

  const createCategory = (name: string): Promise<boolean> =>
    runCategoryMutation(
      () => managerApi.createCategory(name),
      ({ category }) =>
        setInventory((current) =>
          current === null
            ? current
            : { ...current, categories: [...current.categories, category] },
        ),
    );

  const renameCategory = (id: string, name: string): Promise<boolean> =>
    runCategoryMutation(
      () => managerApi.renameCategory(id, name),
      ({ category }) =>
        setInventory((current) =>
          current === null
            ? current
            : {
                ...current,
                categories: current.categories.map((item) =>
                  item.id === id ? category : item,
                ),
              },
        ),
    );

  const reorderCategories = (
    orderedCategoryIds: string[],
  ): Promise<boolean> =>
    runCategoryMutation(
      () => managerApi.reorderCategories(orderedCategoryIds),
      ({ categories }) =>
        setInventory((current) =>
          current === null ? current : { ...current, categories },
        ),
    );

  const deleteCategory = (id: string): Promise<boolean> =>
    runCategoryMutation(
      () => managerApi.deleteCategory(id, { confirm: true }),
      ({ updatedSkillIds }) => {
        const updated = new Set(updatedSkillIds);
        setInventory((current) => {
          if (current === null) return current;
          const moveToUncategorized = (
            skill: (typeof current.skills)[number],
          ) => (updated.has(skill.id) ? { ...skill, categoryId: null } : skill);
          return {
            ...current,
            categories: current.categories.filter(
              (category) => category.id !== id,
            ),
            skills: current.skills.map(moveToUncategorized),
            scan: {
              ...current.scan,
              skills: current.scan.skills.map(moveToUncategorized),
            },
          };
        });
        setPreferences((current) =>
          current.collection.kind === 'category' &&
          current.collection.categoryId === id
            ? { ...current, collection: { kind: 'all' } }
            : current,
        );
      },
    );

  const closeCategoryDialog = (): void => {
    if (categoryBusy) return;
    setCategoryDialogOpen(false);
    setCategoryError('');
    window.setTimeout(() => categoryOpener.current?.focus(), 0);
  };

  const openCategoryDialog = (): void => {
    if (scanning) {
      if (selectedSkillId !== null) {
        setDetailError({
          skillId: selectedSkillId,
          message: '请等待扫描完成',
        });
      }
      return;
    }
    if (
      activeSave.current !== null ||
      activeFavorite.current !== null
    ) {
      if (selectedSkillId !== null) {
        setDetailError({
          skillId: selectedSkillId,
          message: '请等待当前技能修改完成',
        });
      }
      return;
    }
    if (detailDirty) {
      if (selectedSkillId !== null) {
        setDetailError({
          skillId: selectedSkillId,
          message: '请先保存或取消当前修改',
        });
      }
      return;
    }
    setCategoryError('');
    setDetailError(null);
    setCategoryDialogOpen(true);
  };

  useEffect(() => {
    if (selectedSkillId === null || categoryDialogOpen) return;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') closeDetail();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  });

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
    if (activeScan.current !== null || rescanBlockedReason.length > 0) return;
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
  const categorySkillCounts: Record<string, number> = Object.fromEntries(
    inventory.categories.map(({ id }) => [id, 0]),
  );
  for (const skill of inventory.skills) {
    if (skill.categoryId !== null) {
      categorySkillCounts[skill.categoryId] =
        (categorySkillCounts[skill.categoryId] ?? 0) + 1;
    }
  }
  const scanNotices = summarizeScanNotices(inventory.scan);

  return (
    <main className="manager-shell">
      <header className="app-header">
        <div className="header-primary">
          <h1>技能管理器</h1>
          <button
            ref={categoryOpener}
            className="manage-categories-button"
            type="button"
            disabled={scanning}
            onClick={openCategoryDialog}
          >
            <FolderCog aria-hidden="true" size={16} />
            管理分类
          </button>
        </div>
        <p className="scan-summary">
          {inventory.scan.roots.length} 个来源 · {inventory.skills.length} 个技能 ·{' '}
          {scanNotices.total} 个扫描提示
        </p>
      </header>
      <div className={`app-shell${selectedSkill === null ? '' : ' has-detail'}`}>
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
            rescanBlockedReason={rescanBlockedReason}
            onRescan={() => void rescan()}
          />
          {scanNotices.total > 0 && (
            <section className="scan-notices" aria-label="扫描提示">
              <button
                className="scan-notice-toggle"
                type="button"
                aria-controls="scan-notice-details"
                aria-expanded={scanNoticesOpen}
                aria-label={`扫描提示，${scanNotices.total} 项`}
                onClick={() => setScanNoticesOpen((open) => !open)}
              >
                <Info aria-hidden="true" size={15} />
                <span>扫描提示</span>
                <span className="scan-notice-count" aria-hidden="true">
                  {scanNotices.total}
                </span>
                <ChevronDown
                  aria-hidden="true"
                  className={scanNoticesOpen ? 'is-open' : undefined}
                  size={15}
                />
              </button>
              {scanNoticesOpen && (
                <div className="scan-notice-details" id="scan-notice-details">
                  {scanNotices.escapedLinkCount > 0 && (
                    <p>
                      已安全跳过 {scanNotices.escapedLinkCount}{' '}
                      个指向其他目录的快捷链接，对应 Skill 会从实际安装位置读取。
                    </p>
                  )}
                  {scanNotices.messages.map((warning) => (
                    <p key={warning}>{warning}</p>
                  ))}
                </div>
              )}
            </section>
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
            <SkillGrid
              skills={visibleSkills}
              selectedSkillId={selectedSkillId}
              onSelect={selectSkill}
            />
          ) : (
            <SkillList
              skills={visibleSkills}
              selectedSkillId={selectedSkillId}
              onSelect={selectSkill}
            />
          )}
        </section>
        {selectedSkill !== null && (
          <>
            <button
              className="detail-backdrop"
              type="button"
              aria-label="关闭详情"
              onClick={closeDetail}
            />
            <DetailPanel
              skill={selectedSkill}
              categories={inventory.categories}
              favoritePending={favoritePendingId === selectedSkill.id}
              savePending={savePendingId === selectedSkill.id}
              writeBlocked={scanning}
              modal={narrowDetail}
              error={
                detailError?.skillId === selectedSkill.id
                  ? detailError.message
                  : ''
              }
              onClose={closeDetail}
              onFavorite={() => void toggleFavorite()}
              onSave={saveSkill}
              onDirtyChange={setDetailDirty}
            />
          </>
        )}
      </div>
      {categoryDialogOpen && (
        <CategoryDialog
          categories={inventory.categories}
          skillCounts={categorySkillCounts}
          busy={categoryBusy}
          error={categoryError}
          onClose={closeCategoryDialog}
          onCreate={createCategory}
          onRename={renameCategory}
          onReorder={reorderCategories}
          onDelete={deleteCategory}
        />
      )}
    </main>
  );
};

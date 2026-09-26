import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Info, PackagePlus, Tags } from 'lucide-react';

import type {
  InventoryResponse,
  ScanSnapshot,
  UpdateSkillStateRequest,
  UsageResponse,
} from '../shared/types.js';
import { ApiError, createBrowserApi, type SkillManagerApi } from './api.js';
import { TagDialog } from './components/TagDialog.js';
import { InstallSkillDialog } from './components/InstallSkillDialog.js';
import { DetailPanel } from './components/DetailPanel.js';
import { Sidebar } from './components/Sidebar.js';
import { SkillGrid } from './components/SkillGrid.js';
import { SkillList } from './components/SkillList.js';
import { Toolbar } from './components/Toolbar.js';
import { UsageRankingTable } from './components/UsageRankingTable.js';
import {
  DEFAULT_PREFERENCES,
  deriveInventoryCounts,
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
  const [tagDialogOpen, setTagDialogOpen] = useState(false);
  const [tagBusy, setTagBusy] = useState(false);
  const [tagError, setTagError] = useState('');
  const [installDialogOpen, setInstallDialogOpen] = useState(false);
  const [installBusy, setInstallBusy] = useState(false);
  const [installError, setInstallError] = useState('');
  const [newSkillIds, setNewSkillIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [scanNoticesOpen, setScanNoticesOpen] = useState(false);
  const [usage, setUsage] = useState<UsageResponse | null>(null);
  const [usageLoading, setUsageLoading] = useState(false);
  const apiGeneration = useRef(0);
  const activeScan = useRef<number | null>(null);
  const nextScanId = useRef(0);
  const nextMutationId = useRef(0);
  const activeFavorite = useRef<number | null>(null);
  const activeSave = useRef<number | null>(null);
  const activeTagMutation = useRef<number | null>(null);
  const tagRevision = useRef(0);
  const tagOpener = useRef<HTMLButtonElement>(null);
  const installOpener = useRef<HTMLButtonElement>(null);

  const acceptInventory = useCallback((next: InventoryResponse): void => {
    setInventory(next);
    setPreferences((current) => {
      const tagIds = new Set(next.tags.map(({ id }) => id));
      const selectedTagIds = current.selectedTagIds.filter((id) =>
        tagIds.has(id),
      );
      return selectedTagIds.length === current.selectedTagIds.length
        ? current
        : { ...current, selectedTagIds };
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
    activeTagMutation.current = null;
    setInventory(null);
    setScanning(false);
    setScanError('');
    setScanMessage('');
    setSelectedSkillId(null);
    setDetailDirty(false);
    setDetailError(null);
    setFavoritePendingId(null);
    setSavePendingId(null);
    setTagDialogOpen(false);
    setTagBusy(false);
    setTagError('');
    setInstallDialogOpen(false);
    setInstallBusy(false);
    setInstallError('');
    setNewSkillIds(new Set());
    setScanNoticesOpen(false);
    setUsage(null);
    setUsageLoading(false);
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
    if (preferences.scope !== 'usage-ranking' || usage !== null || usageLoading) return;
    const generation = apiGeneration.current;
    setUsageLoading(true);
    void managerApi.getUsage().then(
      (next) => {
        if (apiGeneration.current === generation) setUsage(next);
      },
      () => {
        if (apiGeneration.current === generation) {
          const now = new Date();
          setUsage({
            status: 'unavailable',
            windowStartedAt: new Date(now.getTime() - 90 * 24 * 60 * 60 * 1_000).toISOString(),
            windowEndedAt: now.toISOString(),
            skills: [],
            warnings: [],
            message: '使用数据暂不可用。',
          });
        }
      },
    ).finally(() => {
      if (apiGeneration.current === generation) setUsageLoading(false);
    });
  }, [managerApi, preferences.scope, usage, usageLoading]);

  useEffect(() => {
    savePreferences(window.localStorage, preferences);
  }, [preferences]);

  const tagNames = useMemo(() => {
    const names = Object.create(null) as Record<string, string>;
    for (const { id, name } of inventory?.tags ?? []) names[id] = name;
    return names;
  }, [inventory]);
  const visibleSkills = useMemo(
    () =>
      filterSkills(inventory?.skills ?? [], {
        query,
        source: preferences.source,
        health: preferences.health,
        scope: preferences.scope,
        selectedTagIds: preferences.selectedTagIds,
        tagNames,
      }),
    [inventory, preferences, query, tagNames],
  );
  const selectedSkill =
    inventory?.skills.find(({ id }) => id === selectedSkillId) ?? null;
  const skillMutationPending =
    favoritePendingId !== null || savePendingId !== null;
  const rescanBlockedReason = tagBusy
    ? '请等待标签修改完成后再扫描'
    : installBusy
      ? '请等待 Skill 安装完成后再扫描'
    : skillMutationPending
      ? '请等待当前技能修改完成后再扫描'
      : detailDirty
        ? '请先保存或取消当前修改后再扫描'
        : tagDialogOpen
          ? '请完成或关闭标签管理后再扫描'
          : installDialogOpen
            ? '请完成或关闭 Skill 安装后再扫描'
          : '';

  const patchSkill = useCallback(
    (skillId: string, patch: UpdateSkillStateRequest): void => {
      setInventory((current) => {
        if (current === null) return current;
        const update = (skill: (typeof current.skills)[number]) => {
          if (skill.id !== skillId) return skill;
          return {
            ...skill,
            ...patch,
            ...(patch.tagIds === undefined
              ? {}
              : { tagIds: [...patch.tagIds] }),
          };
        };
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

  const dismissDetail = (): void => {
    const previous = selectedSkillId;
    setSelectedSkillId(null);
    setDetailDirty(false);
    setDetailError(null);
    if (previous !== null) focusSkill(previous);
  };

  const closeDetail = (): void => {
    if (
      detailDirty &&
      !window.confirm('未保存的更改将丢失，继续吗？')
    ) {
      return;
    }
    dismissDetail();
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
      tagDialogOpen ||
      activeTagMutation.current !== null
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
      tagDialogOpen ||
      activeTagMutation.current !== null
    ) {
      return false;
    }
    const generation = apiGeneration.current;
    const initialTagRevision = tagRevision.current;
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
        tagRevision.current !== initialTagRevision
      ) {
        return false;
      }
      patchSkill(skillId, {
        tagIds: [...result.skill.tagIds],
        note: result.skill.note,
      });
      return true;
    } catch (error) {
      if (
        apiGeneration.current === generation &&
        activeSave.current === mutationId &&
        tagRevision.current === initialTagRevision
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

  const runTagMutation = async <T,>(
    request: () => Promise<T>,
    apply: (result: T) => void,
  ): Promise<boolean> => {
    if (activeTagMutation.current !== null || scanning) return false;
    const generation = apiGeneration.current;
    const mutationId = nextMutationId.current + 1;
    nextMutationId.current = mutationId;
    activeTagMutation.current = mutationId;
    setTagBusy(true);
    setTagError('');
    try {
      const result = await request();
      if (
        apiGeneration.current !== generation ||
        activeTagMutation.current !== mutationId
      ) {
        return false;
      }
      tagRevision.current += 1;
      apply(result);
      return true;
    } catch (error) {
      if (
        apiGeneration.current === generation &&
        activeTagMutation.current === mutationId
      ) {
        setTagError(
          error instanceof ApiError ? error.message : '操作失败，请稍后重试。',
        );
      }
      return false;
    } finally {
      if (
        apiGeneration.current === generation &&
        activeTagMutation.current === mutationId
      ) {
        activeTagMutation.current = null;
        setTagBusy(false);
      }
    }
  };

  const createTag = (name: string): Promise<boolean> =>
    runTagMutation(
      () => managerApi.createTag(name),
      ({ tag }) =>
        setInventory((current) =>
          current === null
            ? current
            : { ...current, tags: [...current.tags, tag] },
        ),
    );

  const renameTag = (id: string, name: string): Promise<boolean> =>
    runTagMutation(
      () => managerApi.renameTag(id, name),
      ({ tag }) =>
        setInventory((current) =>
          current === null
            ? current
            : {
                ...current,
                tags: current.tags.map((item) =>
                  item.id === id ? tag : item,
                ),
              },
        ),
    );

  const reorderTags = (
    orderedTagIds: string[],
  ): Promise<boolean> =>
    runTagMutation(
      () => managerApi.reorderTags(orderedTagIds),
      ({ tags }) =>
        setInventory((current) =>
          current === null ? current : { ...current, tags },
        ),
    );

  const deleteTag = (id: string): Promise<boolean> =>
    runTagMutation(
      () => managerApi.deleteTag(id, { confirm: true }),
      ({ updatedSkillIds }) => {
        const updated = new Set(updatedSkillIds);
        setInventory((current) => {
          if (current === null) return current;
          const removeTag = (
            skill: (typeof current.skills)[number],
          ) =>
            updated.has(skill.id)
              ? {
                  ...skill,
                  tagIds: skill.tagIds.filter((tagId) => tagId !== id),
                }
              : skill;
          return {
            ...current,
            tags: current.tags.filter((tag) => tag.id !== id),
            skills: current.skills.map(removeTag),
            scan: {
              ...current.scan,
              skills: current.scan.skills.map(removeTag),
            },
          };
        });
        setPreferences((current) => ({
          ...current,
          selectedTagIds: current.selectedTagIds.filter(
            (tagId) => tagId !== id,
          ),
        }));
      },
    );

  const closeTagDialog = (): void => {
    if (tagBusy) return;
    setTagDialogOpen(false);
    setTagError('');
    window.setTimeout(() => tagOpener.current?.focus(), 0);
  };

  const openTagDialog = (): void => {
    if (scanning || installBusy || installDialogOpen) {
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
    setTagError('');
    setDetailError(null);
    setTagDialogOpen(true);
  };

  const closeInstallDialog = (): void => {
    if (installBusy) return;
    setInstallDialogOpen(false);
    setInstallError('');
    window.setTimeout(() => installOpener.current?.focus(), 0);
  };

  const openInstallDialog = (): void => {
    if (
      scanning ||
      tagBusy ||
      tagDialogOpen ||
      activeSave.current !== null ||
      activeFavorite.current !== null ||
      detailDirty
    ) {
      if (selectedSkillId !== null) {
        setDetailError({
          skillId: selectedSkillId,
          message: detailDirty
            ? '请先保存或取消当前修改'
            : '请等待当前操作完成',
        });
      }
      return;
    }
    setDetailError(null);
    setInstallError('');
    setInstallDialogOpen(true);
  };

  const installSkill = async (url: string): Promise<void> => {
    if (installBusy) return;
    const generation = apiGeneration.current;
    setInstallBusy(true);
    setInstallError('');
    setScanError('');
    setScanMessage('');
    try {
      const result = await managerApi.installSkill(url);
      if (apiGeneration.current !== generation) return;
      acceptInventory(result.inventory);
      setUsage(null);
      setQuery('');
      setPreferences((current) => ({
        ...current,
        scope: 'all',
        source: null,
        health: [],
        selectedTagIds: [],
      }));
      setNewSkillIds((current) => new Set([...current, result.skill.id]));
      setScanMessage(`已安装 ${result.skill.title}，全部技能列表已刷新`);
      setInstallDialogOpen(false);
      window.setTimeout(() => installOpener.current?.focus(), 0);
    } catch (error) {
      if (apiGeneration.current !== generation) return;
      setInstallError(
        error instanceof ApiError
          ? error.message
          : '安装失败，请检查 Skill 地址后重试。',
      );
    } finally {
      if (apiGeneration.current === generation) setInstallBusy(false);
    }
  };

  useEffect(() => {
    if (selectedSkillId === null || tagDialogOpen || installDialogOpen) return;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') closeDetail();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  });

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
      setUsage(null);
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
  const catalogCounts = deriveInventoryCounts(
    inventory.skills,
    inventory.tags,
  );
  const scanNotices = summarizeScanNotices(inventory.scan);

  return (
    <main className="manager-shell">
      <header className="app-header">
        <div className="header-primary">
          <h1>技能管理器</h1>
          <button
            ref={installOpener}
            className="install-skill-button"
            type="button"
            aria-label="安装 Skill"
            disabled={scanning || tagBusy}
            onClick={openInstallDialog}
          >
            <PackagePlus aria-hidden="true" size={16} />
            安装 Skill
          </button>
          <button
            ref={tagOpener}
            className="manage-tags-button"
            type="button"
            aria-label="管理标签"
            disabled={scanning || installBusy}
            onClick={openTagDialog}
          >
            <Tags aria-hidden="true" size={16} />
            管理标签
          </button>
        </div>
        <p className="scan-summary">
          {inventory.scan.roots.length} 个来源 · {inventory.skills.length} 个技能 ·{' '}
          {scanNotices.total} 个扫描提示
        </p>
      </header>
      <div className={`app-shell${selectedSkill === null ? '' : ' has-detail'}`}>
        <Sidebar
          tags={inventory.tags}
          counts={catalogCounts}
          scope={preferences.scope}
          onScopeChange={(scope) =>
            setPreferences((current) => ({ ...current, scope }))
          }
          selectedTagIds={preferences.selectedTagIds}
          tagDisplay={preferences.tagDisplay}
          onTagDisplayChange={(tagDisplay) =>
            setPreferences((current) => ({
              ...current,
              tagDisplay,
              selectedTagIds:
                tagDisplay === 'chips' && current.selectedTagIds.length > 1
                  ? []
                  : current.selectedTagIds,
            }))
          }
          onTagPrimary={(tagId) =>
            setPreferences((current) => ({
              ...current,
              selectedTagIds:
                current.selectedTagIds.length === 1 &&
                current.selectedTagIds[0] === tagId
                  ? []
                  : [tagId],
            }))
          }
          onTagToggle={(tagId) =>
            setPreferences((current) => ({
              ...current,
              selectedTagIds: current.selectedTagIds.includes(tagId)
                ? current.selectedTagIds.filter((id) => id !== tagId)
                : [...current.selectedTagIds, tagId],
            }))
          }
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
            source={preferences.source}
            onSourceChange={(source) =>
              setPreferences((current) => ({ ...current, source }))
            }
            counts={catalogCounts}
            health={preferences.health}
            onHealthChange={(health) =>
              setPreferences((current) => ({ ...current, health }))
            }
            scanning={scanning}
            rescanBlockedReason={rescanBlockedReason}
            onRescan={() => void rescan()}
            ranking={preferences.scope === 'usage-ranking'}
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
          {preferences.scope === 'usage-ranking' && usageLoading ? (
            <div className="empty-state" aria-busy="true"><h2>正在统计使用次数…</h2></div>
          ) : preferences.scope === 'usage-ranking' && usage?.status === 'unavailable' ? (
            <div className="empty-state">
              <h2>{usage.message}</h2>
              <button type="button" onClick={() => setUsage(null)}>重试</button>
            </div>
          ) : inventory.skills.length === 0 ? (
            <div className="empty-state">
              <h2>尚未发现技能</h2>
              <p>检查技能目录后重新扫描。</p>
            </div>
          ) : visibleSkills.length === 0 ? (
            <div className="empty-state">
              <h2>没有符合条件的技能</h2>
            </div>
          ) : preferences.scope === 'usage-ranking' && usage?.status === 'ready' ? (
            <UsageRankingTable
              skills={visibleSkills}
              usage={usage.skills}
              selectedSkillId={selectedSkillId}
              onSelect={selectSkill}
            />
          ) : preferences.view === 'grid' ? (
            <SkillGrid
              skills={visibleSkills}
              tags={inventory.tags}
              selectedSkillId={selectedSkillId}
              onSelect={selectSkill}
              newSkillIds={newSkillIds}
            />
          ) : (
            <SkillList
              skills={visibleSkills}
              tags={inventory.tags}
              selectedSkillId={selectedSkillId}
              onSelect={selectSkill}
              newSkillIds={newSkillIds}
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
              tags={inventory.tags}
              favoritePending={favoritePendingId === selectedSkill.id}
              savePending={savePendingId === selectedSkill.id}
              writeBlocked={
                scanning ||
                tagDialogOpen ||
                tagBusy ||
                installDialogOpen ||
                installBusy
              }
              modal={narrowDetail}
              error={
                detailError?.skillId === selectedSkill.id
                  ? detailError.message
                  : ''
              }
              onClose={dismissDetail}
              onFavorite={() => void toggleFavorite()}
              onSave={saveSkill}
              onDirtyChange={setDetailDirty}
            />
          </>
        )}
      </div>
      {tagDialogOpen && (
        <TagDialog
          tags={inventory.tags}
          skillCounts={catalogCounts.tags}
          busy={tagBusy}
          error={tagError}
          onClose={closeTagDialog}
          onCreate={createTag}
          onRename={renameTag}
          onReorder={reorderTags}
          onDelete={deleteTag}
        />
      )}
      {installDialogOpen && (
        <InstallSkillDialog
          busy={installBusy}
          error={installError}
          onClose={closeInstallDialog}
          onInstall={(url) => void installSkill(url)}
        />
      )}
    </main>
  );
};

import { Grid2X2, List, RefreshCw, Search } from 'lucide-react';

import type { SourceKind } from '../../shared/types.js';
import type { HealthFilter, ViewMode } from '../inventory.js';

export interface ToolbarProps {
  query: string;
  onQueryChange: (query: string) => void;
  view: ViewMode;
  onViewChange: (view: ViewMode) => void;
  sources: readonly SourceKind[];
  onSourcesChange: (sources: SourceKind[]) => void;
  health: readonly HealthFilter[];
  onHealthChange: (health: HealthFilter[]) => void;
  scanning: boolean;
  rescanBlockedReason: string;
  onRescan: () => void;
}

export const Toolbar = ({
  query,
  onQueryChange,
  view,
  onViewChange,
  sources,
  onSourcesChange,
  health,
  onHealthChange,
  scanning,
  rescanBlockedReason,
  onRescan,
}: ToolbarProps) => (
  <div className="toolbar">
    <label className="search-control">
      <Search aria-hidden="true" size={17} />
      <span className="sr-only">搜索技能</span>
      <input
        type="search"
        aria-label="搜索技能"
        value={query}
        placeholder="搜索技能"
        onChange={(event) => onQueryChange(event.currentTarget.value)}
      />
    </label>
    <select
      aria-label="工具栏来源筛选"
      value={sources.length === 1 ? sources[0] : sources.length > 1 ? 'multiple' : 'all'}
      onChange={(event) => {
        const value = event.currentTarget.value;
        onSourcesChange(
          value === 'all' || value === 'multiple' ? [] : [value as SourceKind],
        );
      }}
    >
      <option value="all">全部来源</option>
      {sources.length > 1 && <option value="multiple">多个来源</option>}
      <option value="codex">Codex</option>
      <option value="agents">Agents</option>
      <option value="cc-switch">CC Switch</option>
      <option value="plugin">插件</option>
      <option value="custom">自定义</option>
    </select>
    <select
      aria-label="工具栏状态筛选"
      value={health.length === 1 ? health[0] : health.length > 1 ? 'multiple' : 'all'}
      onChange={(event) => {
        const value = event.currentTarget.value;
        onHealthChange(
          value === 'healthy' || value === 'warning'
            ? [value]
            : [],
        );
      }}
    >
      <option value="all">全部状态</option>
      {health.length > 1 && <option value="multiple">多个状态</option>}
      <option value="healthy">正常</option>
      <option value="warning">有警告</option>
    </select>
    <button
      type="button"
      className="rescan-button"
      aria-label={scanning ? '正在扫描技能' : '重新扫描'}
      aria-describedby={
        rescanBlockedReason.length > 0 ? 'inventory-write-status' : undefined
      }
      title={rescanBlockedReason || '重新扫描'}
      disabled={scanning || rescanBlockedReason.length > 0}
      onClick={onRescan}
    >
      <RefreshCw aria-hidden="true" size={17} />
      <span>{scanning ? '扫描中' : '重新扫描'}</span>
    </button>
    {rescanBlockedReason.length > 0 && (
      <p
        id="inventory-write-status"
        className="inventory-write-status sr-only"
        role="status"
        aria-label="库存写入状态"
      >
        {rescanBlockedReason}
      </p>
    )}
    <div className="segmented-control" role="group" aria-label="视图方式">
      <button
        type="button"
        title="网格视图"
        aria-label="网格视图"
        aria-pressed={view === 'grid'}
        onClick={() => onViewChange('grid')}
      >
        <Grid2X2 aria-hidden="true" size={17} />
      </button>
      <button
        type="button"
        title="列表视图"
        aria-label="列表视图"
        aria-pressed={view === 'list'}
        onClick={() => onViewChange('list')}
      >
        <List aria-hidden="true" size={18} />
      </button>
    </div>
  </div>
);

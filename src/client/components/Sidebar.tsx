import {
  CircleAlert,
  CircleCheck,
  Folder,
  Inbox,
  Library,
  Star,
} from 'lucide-react';

import type { Category, SourceKind } from '../../shared/types.js';
import type {
  CollectionFilter,
  HealthFilter,
  InventoryCounts,
} from '../inventory.js';

export interface SidebarProps {
  categories: readonly Category[];
  counts: InventoryCounts;
  collection: CollectionFilter;
  onCollectionChange: (collection: CollectionFilter) => void;
  sources: readonly SourceKind[];
  onSourceToggle: (source: SourceKind) => void;
  health: readonly HealthFilter[];
  onHealthToggle: (health: HealthFilter) => void;
}

const SOURCE_LABELS: Record<SourceKind, string> = {
  codex: 'Codex',
  agents: 'Agents',
  'cc-switch': 'CC Switch',
  plugin: '插件',
  custom: '自定义',
};

const SOURCE_KINDS = Object.keys(SOURCE_LABELS) as SourceKind[];

const selected = (
  current: CollectionFilter,
  candidate: CollectionFilter,
): boolean =>
  current.kind === candidate.kind &&
  (current.kind !== 'category' ||
    (candidate.kind === 'category' &&
      current.categoryId === candidate.categoryId));

export const Sidebar = ({
  categories,
  counts,
  collection,
  onCollectionChange,
  sources,
  onSourceToggle,
  health,
  onHealthToggle,
}: SidebarProps) => (
  <aside className="sidebar">
    <div className="sidebar-title">
      <Library aria-hidden="true" size={18} />
      <span>技能库</span>
    </div>
    <nav aria-label="技能库">
      <div className="sidebar-section collection-nav">
        <button
          type="button"
          aria-label={`全部技能，${counts.all} 项`}
          aria-current={selected(collection, { kind: 'all' }) ? 'page' : undefined}
          onClick={() => onCollectionChange({ kind: 'all' })}
        >
          <Library aria-hidden="true" size={16} />
          <span>全部技能</span>
          <span aria-hidden="true">{counts.all}</span>
        </button>
        <button
          type="button"
          aria-label={`收藏，${counts.favorites} 项`}
          aria-current={
            selected(collection, { kind: 'favorites' }) ? 'page' : undefined
          }
          onClick={() => onCollectionChange({ kind: 'favorites' })}
        >
          <Star aria-hidden="true" size={16} />
          <span>收藏</span>
          <span aria-hidden="true">{counts.favorites}</span>
        </button>
        <button
          type="button"
          aria-label={`未分类，${counts.uncategorized} 项`}
          aria-current={
            selected(collection, { kind: 'uncategorized' }) ? 'page' : undefined
          }
          onClick={() => onCollectionChange({ kind: 'uncategorized' })}
        >
          <Inbox aria-hidden="true" size={16} />
          <span>未分类</span>
          <span aria-hidden="true">{counts.uncategorized}</span>
        </button>
        {categories.map((category) => {
          const target: CollectionFilter = {
            kind: 'category',
            categoryId: category.id,
          };
          const count = counts.categories[category.id] ?? 0;
          return (
            <button
              type="button"
              key={category.id}
              aria-label={`${category.name}，${count} 项`}
              aria-current={selected(collection, target) ? 'page' : undefined}
              onClick={() => onCollectionChange(target)}
            >
              <Folder aria-hidden="true" size={16} />
              <span>{category.name}</span>
              <span aria-hidden="true">{count}</span>
            </button>
          );
        })}
      </div>
      <div className="sidebar-section" role="group" aria-label="来源筛选">
        <h2>来源</h2>
        {SOURCE_KINDS.map((kind) => (
          <button
            type="button"
            key={kind}
            aria-label={`${SOURCE_LABELS[kind]}，${counts.sources[kind]} 项`}
            aria-pressed={sources.includes(kind)}
            onClick={() => onSourceToggle(kind)}
          >
            <span>{SOURCE_LABELS[kind]}</span>
            <span aria-hidden="true">{counts.sources[kind]}</span>
          </button>
        ))}
      </div>
      <div className="sidebar-section" role="group" aria-label="状态筛选">
        <h2>状态</h2>
        <button
          type="button"
          aria-label={`正常，${counts.healthy} 项`}
          aria-pressed={health.includes('healthy')}
          onClick={() => onHealthToggle('healthy')}
        >
          <CircleCheck aria-hidden="true" size={16} />
          <span>正常</span>
          <span aria-hidden="true">{counts.healthy}</span>
        </button>
        <button
          type="button"
          aria-label={`有警告，${counts.warning} 项`}
          aria-pressed={health.includes('warning')}
          onClick={() => onHealthToggle('warning')}
        >
          <CircleAlert aria-hidden="true" size={16} />
          <span>有警告</span>
          <span aria-hidden="true">{counts.warning}</span>
        </button>
      </div>
    </nav>
  </aside>
);

import {
  CircleAlert,
  CircleCheck,
  Inbox,
  Library,
  List,
  ChartNoAxesColumnIncreasing,
  Star,
  Tag as TagIcon,
  Tags,
} from 'lucide-react';
import type { MouseEvent } from 'react';

import type { Tag } from '../../shared/types.js';
import type {
  HealthFilter,
  InventoryCounts,
  ScopeFilter,
  TagDisplayMode,
} from '../inventory.js';

export interface SidebarProps {
  tags: readonly Tag[];
  counts: InventoryCounts;
  scope: ScopeFilter;
  onScopeChange: (scope: ScopeFilter) => void;
  selectedTagIds: readonly string[];
  onTagPrimary: (tagId: string) => void;
  onTagToggle: (tagId: string) => void;
  tagDisplay: TagDisplayMode;
  onTagDisplayChange: (display: TagDisplayMode) => void;
  health: readonly HealthFilter[];
  onHealthToggle: (health: HealthFilter) => void;
}

export const Sidebar = ({
  tags,
  counts,
  scope,
  onScopeChange,
  selectedTagIds,
  onTagPrimary,
  onTagToggle,
  tagDisplay,
  onTagDisplayChange,
  health,
  onHealthToggle,
}: SidebarProps) => {
  const changeTagDisplay = (
    event: MouseEvent<HTMLButtonElement>,
    display: TagDisplayMode,
  ): void => {
    const navigation = event.currentTarget.closest('nav');
    if (navigation !== null) navigation.scrollLeft = 0;
    onTagDisplayChange(display);
  };

  return (
  <aside className={`sidebar tag-display-${tagDisplay}`}>
    <div className="sidebar-title">
      <Library aria-hidden="true" size={18} />
      <span>技能库</span>
    </div>
    <nav aria-label="技能库">
      <div className="sidebar-section collection-nav">
        <button
          type="button"
          aria-label={`全部技能，${counts.all} 项`}
          aria-current={scope === 'all' ? 'page' : undefined}
          onClick={() => onScopeChange('all')}
        >
          <Library aria-hidden="true" size={16} />
          <span>全部技能</span>
          <span aria-hidden="true">{counts.all}</span>
        </button>
        <button
          type="button"
          aria-label={`收藏，${counts.favorites} 项`}
          aria-current={scope === 'favorites' ? 'page' : undefined}
          onClick={() => onScopeChange('favorites')}
        >
          <Star aria-hidden="true" size={16} />
          <span>收藏</span>
          <span aria-hidden="true">{counts.favorites}</span>
        </button>
        <button
          type="button"
          aria-label={`使用排名，${counts.all} 项`}
          aria-current={scope === 'usage-ranking' ? 'page' : undefined}
          onClick={() => onScopeChange('usage-ranking')}
        >
          <ChartNoAxesColumnIncreasing aria-hidden="true" size={16} />
          <span>使用排名</span>
          <span aria-hidden="true">{counts.all}</span>
        </button>
        <button
          type="button"
          aria-label={`无标签，${counts.untagged} 项`}
          aria-current={scope === 'untagged' ? 'page' : undefined}
          onClick={() => onScopeChange('untagged')}
        >
          <Inbox aria-hidden="true" size={16} />
          <span>无标签</span>
          <span aria-hidden="true">{counts.untagged}</span>
        </button>
      </div>
      <div
        className={`sidebar-section tag-nav is-${tagDisplay}`}
        role="group"
        aria-label="标签筛选"
      >
        <div className="tag-section-header">
          <h2>标签</h2>
          <div className="tag-display-controls" role="group" aria-label="显示方式">
            <button
              type="button"
              aria-label="列表样式"
              title="列表样式"
              aria-pressed={tagDisplay === 'list'}
              onClick={(event) => changeTagDisplay(event, 'list')}
            >
              <List aria-hidden="true" size={16} />
            </button>
            <button
              type="button"
              aria-label="标签样式"
              title="标签样式"
              aria-pressed={tagDisplay === 'chips'}
              onClick={(event) => changeTagDisplay(event, 'chips')}
            >
              <Tags aria-hidden="true" size={16} />
            </button>
          </div>
        </div>
        <div className="tag-scroll-region">
          {tagDisplay === 'chips' ? (
            <div className="tag-chip-list">
              {tags.map((tag) => {
                const count = counts.tags[tag.id] ?? 0;
                const isSelected = selectedTagIds.includes(tag.id);
                return (
                  <button
                    className="tag-filter-chip"
                    key={tag.id}
                    type="button"
                    aria-label={`${tag.name}，${count} 项`}
                    aria-pressed={isSelected}
                    onClick={() => onTagPrimary(tag.id)}
                  >
                    <span title={tag.name}>{tag.name}</span>
                    <span aria-hidden="true">{count}</span>
                  </button>
                );
              })}
            </div>
          ) : (
            tags.map((tag) => {
              const count = counts.tags[tag.id] ?? 0;
              const isSelected = selectedTagIds.includes(tag.id);
              return (
                <div className="tag-filter-row" key={tag.id}>
                  <button
                    className="tag-primary-button"
                    type="button"
                    aria-label={`${tag.name}，${count} 项`}
                    aria-current={
                      isSelected && selectedTagIds.length === 1
                        ? 'page'
                        : undefined
                    }
                    aria-pressed={isSelected}
                    onClick={() => onTagPrimary(tag.id)}
                  >
                    <TagIcon aria-hidden="true" size={16} />
                    <span title={tag.name}>{tag.name}</span>
                    <span aria-hidden="true">{count}</span>
                  </button>
                  <label className="tag-toggle-target">
                    <input
                      className="tag-toggle-checkbox"
                      type="checkbox"
                      checked={isSelected}
                      aria-label={`${isSelected ? '移出' : '加入'}组合筛选 ${tag.name}`}
                      onChange={() => onTagToggle(tag.id)}
                    />
                  </label>
                </div>
              );
            })
          )}
        </div>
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
};

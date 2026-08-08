import { Star, TriangleAlert } from 'lucide-react';

import type { SkillRecord, Tag } from '../../shared/types.js';
import { skillHasWarning } from '../inventory.js';
import { TagBadges } from './TagBadges.js';

export interface SkillGridProps {
  skills: readonly SkillRecord[];
  tags: readonly Tag[];
  selectedSkillId: string | null;
  onSelect: (skillId: string) => void;
}

const SOURCE_LABELS = {
  codex: 'Codex',
  agents: 'Agents',
  'cc-switch': 'CC Switch',
  plugin: '插件',
  custom: '自定义',
} as const;
const SOURCE_ORDER = ['codex', 'agents', 'cc-switch', 'plugin', 'custom'] as const;

const SourceSummary = ({ sources }: Pick<SkillRecord, 'sources'>) => {
  const availableKinds = new Set(sources.map((source) => source.kind));
  const kinds = SOURCE_ORDER.filter((kind) => availableKinds.has(kind));
  const visibleKinds = kinds.slice(0, 2);
  const hiddenKinds = kinds.slice(2);
  const hiddenLabels = hiddenKinds.map((kind) => SOURCE_LABELS[kind]);
  const overflowLabel = `还有 ${hiddenKinds.length} 个来源：${hiddenLabels.join('、')}`;

  return (
    <div className="source-badges">
      {visibleKinds.map((kind) => (
        <span className={`source-badge source-${kind}`} key={kind}>
          {SOURCE_LABELS[kind]}
        </span>
      ))}
      {hiddenKinds.length > 0 && (
        <span className="source-overflow" aria-label={overflowLabel} title={overflowLabel}>
          +{hiddenKinds.length}
        </span>
      )}
    </div>
  );
};

export const SkillGrid = ({ skills, tags, selectedSkillId, onSelect }: SkillGridProps) => (
  <ul className="skill-grid" data-testid="inventory-results" aria-label="技能">
    {skills.map((skill) => (
      <li key={skill.id}>
        <article
          className={`skill-card${selectedSkillId === skill.id ? ' is-selected' : ''}`}
        >
          <div className="skill-card-header">
            <SourceSummary sources={skill.sources} />
            <div className="skill-state-icons">
              {skill.favorite && (
                <Star
                  className="favorite-icon"
                  aria-label={`${skill.title} 已收藏`}
                  fill="currentColor"
                  size={16}
                />
              )}
              {skillHasWarning(skill) && (
                <TriangleAlert
                  className="warning-icon"
                  aria-label={`${skill.title} 有警告`}
                  size={17}
                />
              )}
            </div>
          </div>
          <h2 title={skill.title}>{skill.title}</h2>
          <TagBadges skillTagIds={skill.tagIds} tags={tags} />
          <p className="skill-description" title={skill.description}>{skill.description}</p>
          <p className="prompt-preview">{skill.prompt.text}</p>
          <button
            className="skill-item-button"
            type="button"
            aria-label={skill.title}
            aria-pressed={selectedSkillId === skill.id}
            data-skill-id={skill.id}
            onClick={() => onSelect(skill.id)}
          />
        </article>
      </li>
    ))}
  </ul>
);

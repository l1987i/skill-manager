import { Star, TriangleAlert } from 'lucide-react';

import type { SkillRecord, Tag } from '../../shared/types.js';
import { skillHasWarning } from '../inventory.js';
import { TagBadges } from './TagBadges.js';

export interface SkillListProps {
  skills: readonly SkillRecord[];
  tags: readonly Tag[];
  selectedSkillId: string | null;
  onSelect: (skillId: string) => void;
  newSkillIds?: ReadonlySet<string>;
}

const SOURCE_LABELS = {
  codex: 'Codex',
  agents: 'Agents',
  'cc-switch': 'CC Switch',
  plugin: '插件',
  workbuddy: 'WorkBuddy',
  claude: 'Claude Code',
  custom: '自定义',
} as const;

export const SkillList = ({
  skills,
  tags,
  selectedSkillId,
  onSelect,
  newSkillIds = new Set(),
}: SkillListProps) => (
  <ul className="skill-list" data-testid="inventory-results" aria-label="技能">
    {skills.map((skill) => (
      <li key={skill.id}>
        <article
          className={`skill-row${selectedSkillId === skill.id ? ' is-selected' : ''}`}
        >
          <div className="source-badges">
            {skill.sources.map((source) => (
              <span className={`source-badge source-${source.kind}`} key={`${source.kind}:${source.path}`}>
                {SOURCE_LABELS[source.kind]}
              </span>
            ))}
          </div>
          <div className="skill-title-line">
            <h2 title={skill.title}>{skill.title}</h2>
            {newSkillIds.has(skill.id) && <span className="new-skill-badge">新增</span>}
          </div>
          <p className="skill-description" title={skill.description}>{skill.description}</p>
          <TagBadges skillTagIds={skill.tagIds} tags={tags} />
          <p className="prompt-preview">{skill.prompt.text}</p>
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

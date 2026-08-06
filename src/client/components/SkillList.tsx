import { Star, TriangleAlert } from 'lucide-react';

import type { SkillRecord } from '../../shared/types.js';
import { skillHasWarning } from '../inventory.js';

export interface SkillListProps {
  skills: readonly SkillRecord[];
}

const SOURCE_LABELS = {
  codex: 'Codex',
  agents: 'Agents',
  'cc-switch': 'CC Switch',
  plugin: '插件',
  custom: '自定义',
} as const;

export const SkillList = ({ skills }: SkillListProps) => (
  <div className="skill-list" data-testid="inventory-results" role="list">
    {skills.map((skill) => (
      <article className="skill-row" key={skill.id} role="listitem">
        <div className="source-badges">
          {skill.sources.map((source) => (
            <span className={`source-badge source-${source.kind}`} key={`${source.kind}:${source.path}`}>
              {SOURCE_LABELS[source.kind]}
            </span>
          ))}
        </div>
        <h2 title={skill.title}>{skill.title}</h2>
        <p className="skill-description" title={skill.description}>{skill.description}</p>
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
      </article>
    ))}
  </div>
);

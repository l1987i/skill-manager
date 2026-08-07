import type { Tag } from '../../shared/types.js';

export interface TagBadgesProps {
  skillTagIds: readonly string[];
  tags: readonly Tag[];
}

const MAX_VISIBLE_TAGS = 3;

export const TagBadges = ({ skillTagIds, tags }: TagBadgesProps) => {
  const skillTagIdSet = new Set(skillTagIds);
  const resolvedTags = tags.filter(({ id }) => skillTagIdSet.has(id));
  const visibleTags = resolvedTags.slice(0, MAX_VISIBLE_TAGS);
  const overflowCount = resolvedTags.length - visibleTags.length;

  return (
    <div className="skill-tags" role="list" aria-label="技能标签">
      {visibleTags.map((tag) => (
        <span className="tag-badge" role="listitem" title={tag.name} key={tag.id}>
          {tag.name}
        </span>
      ))}
      {overflowCount > 0 && (
        <span
          className="tag-overflow"
          role="listitem"
          aria-label={`还有 ${overflowCount} 个标签`}
        >
          +{overflowCount}
        </span>
      )}
    </div>
  );
};

import type { CSSProperties } from 'react';

import type { SkillRecord, SkillUsageRecord } from '../../shared/types.js';

const SOURCE_LABELS = {
  codex: 'Codex',
  agents: 'Agents',
  'cc-switch': 'CC Switch',
  plugin: '插件',
  workbuddy: 'WorkBuddy',
  claude: 'Claude Code',
  custom: '自定义',
} as const;

export interface UsageRankingTableProps {
  skills: readonly SkillRecord[];
  usage: readonly SkillUsageRecord[];
  selectedSkillId: string | null;
  onSelect: (skillId: string) => void;
}

export const UsageRankingTable = ({
  skills,
  usage,
  selectedSkillId,
  onSelect,
}: UsageRankingTableProps) => {
  const byId = new Map(usage.map((record) => [record.skillId, record]));
  const ranked = [...skills].sort((left, right) => {
    const leftUsage = byId.get(left.id);
    const rightUsage = byId.get(right.id);
    const countDifference = (rightUsage?.count ?? 0) - (leftUsage?.count ?? 0);
    if (countDifference !== 0) return countDifference;
    const recentDifference = (rightUsage?.lastUsedAt ?? '').localeCompare(leftUsage?.lastUsedAt ?? '');
    return recentDifference !== 0
      ? recentDifference
      : left.title.localeCompare(right.title, 'zh-CN');
  });
  const maximum = Math.max(0, ...ranked.map((skill) => byId.get(skill.id)?.count ?? 0));

  return (
    <div className="usage-table-shell" data-testid="inventory-results">
      <table className="usage-table" aria-label="近 90 天 Skill 使用排名">
        <thead>
          <tr>
            <th scope="col">Skill</th>
            <th scope="col">来源</th>
            <th scope="col">近 90 天使用次数</th>
            <th scope="col">调用量</th>
          </tr>
        </thead>
        <tbody>
          {ranked.map((skill) => {
            const record = byId.get(skill.id);
            const count = record?.count ?? 0;
            const width = maximum === 0 ? 0 : (count / maximum) * 100;
            const style = { '--usage-width': `${width}%` } as CSSProperties;
            return (
              <tr className={selectedSkillId === skill.id ? 'is-selected' : undefined} key={skill.id}>
                <td className="usage-skill-cell">
                  <button
                    type="button"
                    data-skill-id={skill.id}
                    aria-pressed={selectedSkillId === skill.id}
                    onClick={() => onSelect(skill.id)}
                  >
                    <strong>{skill.title}</strong>
                    <span title={skill.description}>{skill.description}</span>
                  </button>
                </td>
                <td className="usage-source-cell">
                  {skill.sources.map((source) => (
                    <span className={`source-badge source-${source.kind}`} key={`${source.kind}:${source.path}`}>
                      {SOURCE_LABELS[source.kind]}
                    </span>
                  ))}
                </td>
                <td className="usage-count-cell">{count} 次</td>
                <td>
                  <div
                    className={`usage-bar${count === 0 ? ' is-zero' : ''}`}
                    role="img"
                    aria-label={`${skill.title}，近 90 天使用 ${count} 次`}
                    title={`${count} 次`}
                    style={style}
                  >
                    <span className="usage-bar-track"><span className="usage-bar-fill" /></span>
                    {count === 0 && <span className="usage-zero-label">未使用</span>}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
};

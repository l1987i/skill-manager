import type { SkillRecord, Tag, UserData } from '../shared/types.js';

const freezeDefinitionCatalog = <
  const Catalog extends readonly (readonly unknown[])[],
>(catalog: Catalog): Catalog => {
  for (const definition of catalog) Object.freeze(definition);
  return Object.freeze(catalog);
};

export const BUILTIN_TAG_DEFINITIONS = freezeDefinitionCatalog([
  ['writing', '写作'],
  ['product-design', '产品设计'],
  ['user-research', '用户研究'],
  ['research-analysis', '研究分析'],
  ['visual-design', '视觉设计'],
  ['software-development', '软件开发'],
  ['development-workflow', '开发工作流'],
  ['debug-testing', '调试测试'],
  ['data-processing', '数据处理'],
  ['document-processing', '文档处理'],
  ['knowledge-management', '知识管理'],
  ['automation', '自动化'],
  ['project-collaboration', '项目协作'],
  ['skill-development', 'Skill 开发'],
  ['codex', 'Codex'],
  ['openai', 'OpenAI'],
  ['figma', 'Figma'],
  ['obsidian', 'Obsidian'],
  ['office', 'Office'],
  ['content-operations', '内容运营'],
  ['webpage', '网页'],
  ['document', '文档'],
  ['presentation', '演示文稿'],
  ['spreadsheet', '表格'],
  ['image', '图片'],
  ['video', '视频'],
  ['audio', '音频'],
  ['prototype', '原型'],
  ['chart', '图表'],
]);

export type BuiltInRuleKey = (typeof BUILTIN_TAG_DEFINITIONS)[number][0];

export interface BuiltInTagDefinition {
  readonly id: string;
  readonly ruleKey: BuiltInRuleKey;
  readonly name: string;
}

export const builtInTagId = (ruleKey: string): string => `builtin:${ruleKey}`;

export const BUILTIN_TAGS: readonly Readonly<BuiltInTagDefinition>[] =
  Object.freeze(
    BUILTIN_TAG_DEFINITIONS.map(([ruleKey, name]) =>
      Object.freeze({
        id: builtInTagId(ruleKey),
        ruleKey,
        name,
      }),
    ),
  );

const BUILTIN_RULE_KEYS = new Set<BuiltInRuleKey>(
  BUILTIN_TAG_DEFINITIONS.map(([ruleKey]) => ruleKey),
);

const CURRENT_SKILL_OVERRIDES = {
  'dianzi-pinggu': ['product-design', 'research-analysis'],
  'fangan-tiaoci': ['product-design', 'research-analysis'],
  'fangxiang-panduan': ['product-design', 'research-analysis'],
  'haodazi-prototype-design': [
    'product-design',
    'visual-design',
    'prototype',
    'figma',
  ],
  'make-prd': ['product-design', 'writing', 'document'],
  'pm-make': ['product-design', 'research-analysis', 'document'],
  'pmf-fangxiang-pinggu': [
    'user-research',
    'research-analysis',
    'product-design',
  ],
  'xuqiu-kuaiping': ['product-design', 'research-analysis'],
  'xuqiu-youxianji-panduan': ['product-design', 'research-analysis'],
  'weekly-report-generator': ['writing', 'content-operations', 'document'],
  'video-to-subtitle-summary': ['video', 'audio', 'content-operations'],
  'obsidian-markdown': ['knowledge-management', 'obsidian', 'document'],
} as const satisfies Partial<Record<string, readonly BuiltInRuleKey[]>>;

const RULE_TERMS: Readonly<
  Record<BuiltInRuleKey, readonly string[]>
> = {
  writing: ['writing', 'writer', 'rewrite', 'copywriting', '文章', '写作', '改稿'],
  'product-design': [
    'product design',
    'product manager',
    'prd',
    'requirement',
    '需求',
    '产品设计',
    '产品方案',
  ],
  'user-research': [
    'user research',
    'user interview',
    'customer research',
    '用户研究',
    '用户访谈',
    '问卷',
  ],
  'research-analysis': [
    'research analysis',
    'analyze',
    'analysis',
    'insight',
    '研究分析',
    '洞察',
    '评估',
  ],
  'visual-design': [
    'visual design',
    'graphic design',
    'design system',
    'ui design',
    '视觉设计',
    '设计系统',
  ],
  'software-development': [
    'software development',
    'implement',
    'codebase',
    'coding',
    'frontend',
    'backend',
    '软件开发',
    '编程',
  ],
  'development-workflow': [
    'development workflow',
    'git',
    'worktree',
    'pull request',
    'code review',
    '开发工作流',
  ],
  'debug-testing': [
    'debug',
    'testing',
    'test failure',
    'diagnose',
    '调试',
    '测试',
  ],
  'data-processing': [
    'data processing',
    'dataset',
    'data transform',
    '数据处理',
    '数据清洗',
  ],
  'document-processing': [
    'document processing',
    'document conversion',
    'extract document',
    '文档处理',
    '文档转换',
  ],
  'knowledge-management': [
    'knowledge management',
    'knowledge base',
    'second brain',
    '知识管理',
    '知识库',
  ],
  automation: ['automation', 'automate', 'workflow automation', '自动化'],
  'project-collaboration': [
    'project collaboration',
    'team workflow',
    'project management',
    '项目协作',
    '团队协作',
  ],
  'skill-development': [
    'skill creator',
    'skill development',
    'create skill',
    'skill.md',
    'skill 开发',
    '技能开发',
  ],
  codex: ['codex'],
  openai: ['openai', 'gpt', 'chatgpt'],
  figma: ['figma', 'figjam', 'code connect'],
  obsidian: ['obsidian', 'wikilink', 'vault'],
  office: ['microsoft office', 'powerpoint', 'excel', 'word document', 'office'],
  'content-operations': [
    'content operations',
    'content strategy',
    'social media',
    '内容运营',
    '内容策略',
  ],
  webpage: ['webpage', 'website', 'html page', 'landing page', '网页', '网站'],
  document: [
    'document',
    'docx',
    'markdown',
    '.md',
    'word',
    '文档',
    '报告',
  ],
  presentation: [
    'presentation',
    'slide deck',
    'slides',
    'powerpoint',
    'pptx',
    '演示文稿',
    '幻灯片',
  ],
  spreadsheet: ['spreadsheet', 'excel', 'xlsx', 'csv', '表格', '电子表格'],
  image: ['image', 'photo', 'illustration', 'png', 'jpeg', '图片', '图像'],
  video: ['video', 'subtitle', 'mp4', '视频', '字幕'],
  audio: ['audio', 'speech', 'podcast', 'mp3', 'wav', '音频', '语音'],
  prototype: ['prototype', 'wireframe', 'mockup', '原型', '线框图'],
  chart: ['chart', 'graph', 'plot', 'visualization', '图表', '可视化'],
};

const PLATFORM_RULES = new Set<BuiltInRuleKey>([
  'codex',
  'openai',
  'figma',
  'obsidian',
  'office',
]);

const ARTIFACT_RULES = new Set<BuiltInRuleKey>([
  'webpage',
  'document',
  'presentation',
  'spreadsheet',
  'image',
  'video',
  'audio',
  'prototype',
  'chart',
]);

const CORE_TASK_RULES = new Set<BuiltInRuleKey>([
  'product-design',
  'user-research',
  'research-analysis',
  'visual-design',
  'software-development',
  'development-workflow',
  'debug-testing',
  'data-processing',
  'document-processing',
  'knowledge-management',
  'automation',
  'project-collaboration',
  'skill-development',
  'content-operations',
]);

const ruleSignalWeight = (ruleKey: BuiltInRuleKey): number => {
  if (PLATFORM_RULES.has(ruleKey)) return 4;
  if (ARTIFACT_RULES.has(ruleKey)) return 3;
  if (CORE_TASK_RULES.has(ruleKey)) return 2;
  return 1;
};

const normalize = (value: string): string =>
  value.normalize('NFKC').toLocaleLowerCase('en-US').replace(/\s+/g, ' ').trim();

const escapeRegExp = (value: string): string =>
  value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const matchesRuleTerm = (text: string, rawTerm: string): boolean => {
  const term = normalize(rawTerm);
  if (/\p{Script=Han}/u.test(term)) return text.includes(term);

  const leftBoundary = /^[a-z0-9]/.test(term) ? '(?:^|[^a-z0-9])' : '';
  const rightBoundary = /[a-z0-9]$/.test(term) ? '(?=$|[^a-z0-9])' : '';
  return new RegExp(
    `${leftBoundary}${escapeRegExp(term)}${rightBoundary}`,
    'u',
  ).test(text);
};

interface WeightedText {
  text: string;
  weight: number;
}

const normalizedInputs = (skill: SkillRecord): WeightedText[] => {
  const inputs: WeightedText[] = [
    { text: skill.id, weight: 10 },
    { text: skill.canonicalName, weight: 10 },
    { text: skill.title, weight: 8 },
    { text: skill.description, weight: 5 },
    { text: skill.prompt.text, weight: 4 },
  ];

  for (const source of skill.sources) {
    inputs.push({ text: source.kind, weight: 9 });
    if (source.plugin) {
      inputs.push({ text: source.plugin.name, weight: 12 });
      if (source.plugin.marketplace) {
        inputs.push({ text: source.plugin.marketplace, weight: 7 });
      }
    }
  }

  const byText = new Map<string, number>();
  for (const input of inputs) {
    const text = normalize(input.text);
    if (text.length === 0) continue;
    byText.set(text, Math.max(input.weight, byText.get(text) ?? 0));
  }
  return [...byText].map(([text, weight]) => ({ text, weight }));
};

const uniqueEnabledRules = (
  rules: readonly BuiltInRuleKey[],
  disabled: ReadonlySet<string>,
): BuiltInRuleKey[] => {
  const result: BuiltInRuleKey[] = [];
  for (const rule of rules) {
    if (
      result.length < 4 &&
      BUILTIN_RULE_KEYS.has(rule) &&
      !disabled.has(rule) &&
      !result.includes(rule)
    ) {
      result.push(rule);
    }
  }
  return result;
};

const fallbackRules = (technical: boolean): readonly BuiltInRuleKey[] =>
  technical
    ? [
        'development-workflow',
        'software-development',
        'automation',
        'project-collaboration',
      ]
    : [
        'automation',
        'project-collaboration',
        'development-workflow',
        'software-development',
      ];

const fillToTwo = (
  rules: readonly BuiltInRuleKey[],
  disabled: ReadonlySet<string>,
  technical: boolean,
  scoredRules: readonly BuiltInRuleKey[] = [],
): BuiltInRuleKey[] => {
  const result = uniqueEnabledRules(rules, disabled);
  for (const rule of [
    ...scoredRules,
    ...fallbackRules(technical),
    ...BUILTIN_TAG_DEFINITIONS.map(([ruleKey]) => ruleKey),
  ]) {
    if (result.length >= 2) break;
    if (!disabled.has(rule) && !result.includes(rule)) result.push(rule);
  }
  return result;
};

export const classifySkillRules = (
  skill: SkillRecord,
  disabledRuleKeys: readonly string[] = [],
): BuiltInRuleKey[] => {
  const disabled = new Set(disabledRuleKeys);
  const normalizedIdentities = [skill.id, skill.canonicalName].map(normalize);
  const overrideKey = normalizedIdentities.find(
    (identity): identity is keyof typeof CURRENT_SKILL_OVERRIDES =>
      Object.hasOwn(CURRENT_SKILL_OVERRIDES, identity),
  );
  const inputs = normalizedInputs(skill);
  const technical = skill.sources.some(({ kind }) => kind === 'plugin') ||
    inputs.some(({ text }) =>
      /\b(code|coding|developer|development|plugin|api|git)\b|软件开发|代码|编程|调试|测试/.test(
        text,
      ),
    );
  const scored = BUILTIN_TAG_DEFINITIONS.map(([ruleKey], index) => {
    const score = inputs.reduce((total, input) => {
      const matches = RULE_TERMS[ruleKey].filter((term) =>
        matchesRuleTerm(input.text, term),
      ).length;
      return total + matches * input.weight * ruleSignalWeight(ruleKey);
    }, 0);
    return { ruleKey, score, index };
  })
    .filter(({ ruleKey, score }) => score > 0 && !disabled.has(ruleKey))
    .sort((left, right) => right.score - left.score || left.index - right.index)
    .slice(0, 4)
    .map(({ ruleKey }) => ruleKey);

  if (overrideKey) {
    const overrideRules = uniqueEnabledRules(
      CURRENT_SKILL_OVERRIDES[overrideKey],
      disabled,
    );
    return overrideRules.length >= 2
      ? overrideRules
      : fillToTwo(overrideRules, disabled, technical, scored);
  }

  return fillToTwo(scored, disabled, technical);
};

export const ensureBuiltInTags = (data: UserData, now: string): UserData => {
  const disabled = new Set(data.disabledRuleKeys);
  const tagsById = new Map(data.tags.map((tag) => [tag.id, tag]));
  const existingRuleKeys = new Set(
    data.tags
      .map(({ ruleKey }) => ruleKey)
      .filter((ruleKey): ruleKey is string => ruleKey !== null),
  );
  const missing: Tag[] = [];
  for (const { id, name, ruleKey } of BUILTIN_TAGS) {
    if (disabled.has(ruleKey) || existingRuleKeys.has(ruleKey)) continue;
    const idOwner = tagsById.get(id);
    if (idOwner !== undefined && idOwner.ruleKey !== ruleKey) {
      throw new Error('Built-in tag ID conflict');
    }
    missing.push({ id, name, ruleKey, createdAt: now, updatedAt: now });
  }

  if (missing.length === 0) return data;
  return { ...data, tags: [...data.tags, ...missing] };
};

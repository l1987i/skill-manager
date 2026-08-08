import { describe, expect, it } from 'vitest';

import { validateLiveInventory } from '../../scripts/verify-live-tags.js';
import {
  makeClientInventory,
  makeClientSkill,
  makeClientTag,
} from '../helpers/client-fakes.js';

import type { InventoryResponse, Tag } from '../../src/shared/types.js';

const makeTagCatalog = (size: number): Tag[] =>
  Array.from({ length: size }, (_, index) =>
    makeClientTag({
      id: `tag-${index + 1}`,
      name: index === 0 ? '写作' : index === 1 ? '产品设计' : `标签 ${index + 1}`,
      ruleKey: index === 0 ? 'writing' : `rule-${index + 1}`,
    }),
  );

const makeInventory = (
  overrides: Partial<InventoryResponse> = {},
): InventoryResponse => {
  const tags = overrides.tags ?? makeTagCatalog(20);
  const skills = overrides.skills ?? [
    makeClientSkill({
      id: 'han-writing',
      tagIds: [tags[0]!.id, tags[1]!.id],
    }),
  ];
  return makeClientInventory({ tags, skills, ...overrides });
};

describe('validateLiveInventory', () => {
  it.each([20, 30])(
    'accepts a valid inventory at the %i-tag catalog boundary',
    (catalogSize) => {
      const result = validateLiveInventory(
        makeInventory({ tags: makeTagCatalog(catalogSize) }),
      );

      expect(result).toEqual({
        lines: ['han-writing\t写作、产品设计'],
        skillCount: 1,
        tagCount: catalogSize,
      });
    },
  );

  it.each([19, 31])('rejects a %i-tag catalog', (catalogSize) => {
    expect(() =>
      validateLiveInventory(
        makeInventory({ tags: makeTagCatalog(catalogSize) }),
      ),
    ).toThrow('Tag catalog size');
  });

  it.each([1, 5])('rejects a Skill with %i tag assignments', (tagCount) => {
    const tags = makeTagCatalog(20);
    const skill = makeClientSkill({
      id: `bad-count-${tagCount}`,
      tagIds: tags.slice(0, tagCount).map(({ id }) => id),
    });

    expect(() =>
      validateLiveInventory(makeInventory({ tags, skills: [skill] })),
    ).toThrow(`bad-count-${tagCount}`);
  });

  it('rejects an unknown tag ID and identifies its Skill', () => {
    const tags = makeTagCatalog(20);
    const skill = makeClientSkill({
      id: 'unknown-tag-skill',
      tagIds: [tags[0]!.id, 'missing-tag'],
    });

    expect(() =>
      validateLiveInventory(makeInventory({ tags, skills: [skill] })),
    ).toThrow(/unknown-tag-skill.*missing-tag/);
  });
});

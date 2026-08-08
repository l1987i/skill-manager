import { describe, expect, it } from 'vitest';

import {
  fetchLiveInventory,
  validateLiveInventory,
} from '../../scripts/verify-live-tags.js';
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
  const base = makeClientInventory({ tags, skills });
  const scan = overrides.scan ?? {
    ...base.scan,
    skills: structuredClone(skills),
    roots: [
      {
        ...base.scan.roots[0]!,
        skillIds: skills.map(({ id }) => id),
      },
    ],
  };
  return { ...base, tags, skills, scan, ...overrides };
};

const jsonResponse = (
  body: unknown,
  overrides: { ok?: boolean; status?: number } = {},
) => ({
  ok: overrides.ok ?? true,
  status: overrides.status ?? 200,
  json: async (): Promise<unknown> => body,
});

describe('validateLiveInventory', () => {
  it.each([20, 30])(
    'accepts unknown valid inventory at the %i-tag catalog boundary',
    (catalogSize) => {
      const result = validateLiveInventory(
        makeInventory({ tags: makeTagCatalog(catalogSize) }) as unknown,
      );

      expect(result).toEqual({
        lines: ['han-writing\t写作、产品设计'],
        skillCount: 1,
        tagCount: catalogSize,
      });
    },
  );

  it('allows the same Skill to be reported by multiple roots', () => {
    const inventory = makeInventory();
    inventory.scan.roots.push({
      ...inventory.scan.roots[0]!,
      kind: 'agents',
      root: '/safe/agents',
      skillIds: ['han-writing'],
    });

    expect(() => validateLiveInventory(inventory)).not.toThrow();
  });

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

  it('rejects duplicate tag IDs', () => {
    const tags = makeTagCatalog(20);
    tags[1] = { ...tags[1]!, id: tags[0]!.id };

    expect(() => validateLiveInventory(makeInventory({ tags }))).toThrow(
      /duplicate tag ID/i,
    );
  });

  it.each([
    ['inventory.skills', false],
    ['inventory.scan.skills', true],
  ])('rejects duplicate Skill IDs in %s', (_scope, scanOnly) => {
    const inventory = makeInventory();
    const duplicate = structuredClone(inventory.skills[0]!);
    if (scanOnly) inventory.scan.skills.push(duplicate);
    else inventory.skills.push(duplicate);

    expect(() => validateLiveInventory(inventory)).toThrow(
      /duplicate skill ID/i,
    );
  });

  it('rejects duplicate tagIds within a Skill', () => {
    const tags = makeTagCatalog(20);
    const skill = makeClientSkill({
      id: 'duplicate-tags',
      tagIds: [tags[0]!.id, tags[0]!.id],
    });

    expect(() =>
      validateLiveInventory(makeInventory({ tags, skills: [skill] })),
    ).toThrow(/duplicate-tags.*duplicate tag ID/i);
  });

  it.each(['   ', 'bad\ttag', 'bad\ntag', 'bad\rtag'])(
    'rejects an unsafe tag name %j',
    (name) => {
      const tags = makeTagCatalog(20);
      tags[0] = { ...tags[0]!, name };

      expect(() => validateLiveInventory(makeInventory({ tags }))).toThrow(
        /tag name/i,
      );
    },
  );

  it('rejects a Skill ID that could break line-oriented output', () => {
    const tags = makeTagCatalog(20);
    const skill = makeClientSkill({
      id: 'bad\nskill',
      tagIds: [tags[0]!.id, tags[1]!.id],
    });

    expect(() =>
      validateLiveInventory(makeInventory({ tags, skills: [skill] })),
    ).toThrow(/skill ID/i);
  });

  it.each([
    [
      'scan Skills',
      (inventory: InventoryResponse) => {
        inventory.scan.skills = [];
      },
    ],
    [
      'root Skill IDs',
      (inventory: InventoryResponse) => {
        inventory.scan.roots[0]!.skillIds = [];
      },
    ],
  ])('rejects mismatched inventory coverage in %s', (_scope, mutate) => {
    const inventory = makeInventory();
    mutate(inventory);

    expect(() => validateLiveInventory(inventory)).toThrow(/coverage/i);
  });

  it.each([
    null,
    {},
    { tags: [], skills: [], scan: null },
    { tags: {}, skills: [], scan: { skills: [], roots: [] } },
  ])('rejects malformed runtime input %#', (inventory) => {
    expect(() => validateLiveInventory(inventory)).toThrow(/inventory/i);
  });
});

describe('fetchLiveInventory', () => {
  it('fetches the dedicated read-only endpoint with a timeout signal', async () => {
    let requestedUrl = '';
    let requestedSignal: AbortSignal | null | undefined;
    const result = await fetchLiveInventory(async (url, init) => {
      requestedUrl = url;
      requestedSignal = init.signal;
      return jsonResponse(makeInventory());
    });

    expect(requestedUrl).toBe(
      'http://127.0.0.1:43127/api/inventory/read-only',
    );
    expect(requestedSignal).toBeInstanceOf(AbortSignal);
    expect(result.skillCount).toBe(1);
  });

  it('rejects a non-success HTTP response', async () => {
    await expect(
      fetchLiveInventory(async () =>
        jsonResponse(null, { ok: false, status: 503 }),
      ),
    ).rejects.toThrow('HTTP 503');
  });

  it('rejects an invalid JSON response', async () => {
    await expect(
      fetchLiveInventory(async () => ({
        ok: true,
        status: 200,
        json: async () => Promise.reject(new SyntaxError('private body')),
      })),
    ).rejects.toThrow(/invalid JSON/i);
  });

  it('maps a network failure without exposing its details', async () => {
    await expect(
      fetchLiveInventory(async () =>
        Promise.reject(new Error('/private/network detail')),
      ),
    ).rejects.toThrow('Inventory request failed.');
  });

  it('aborts a request that exceeds the timeout', async () => {
    await expect(
      fetchLiveInventory(
        async (_url, init) =>
          await new Promise((_, reject) => {
            init.signal?.addEventListener(
              'abort',
              () => reject(init.signal?.reason),
              { once: true },
            );
          }),
        1,
      ),
    ).rejects.toThrow(/timed out/i);
  });
});

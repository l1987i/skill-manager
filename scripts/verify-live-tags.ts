import { pathToFileURL } from 'node:url';

const LIVE_INVENTORY_URL =
  'http://127.0.0.1:43127/api/inventory/read-only';
const DEFAULT_TIMEOUT_MS = 10_000;
const CONTROL_CHARACTER = /[\u0000-\u001f\u007f]/u;

interface InventoryHttpResponse {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}

interface InventoryRequestInit {
  headers: { Accept: string };
  signal: AbortSignal;
}

export type InventoryFetch = (
  url: string,
  init: InventoryRequestInit,
) => Promise<InventoryHttpResponse>;

export interface LiveInventoryValidation {
  lines: string[];
  skillCount: number;
  tagCount: number;
}

interface ParsedSkill {
  id: string;
  tagIds: string[];
}

const asRecord = (value: unknown, label: string): Record<string, unknown> => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`${label} must be an object.`);
  }
  return value as Record<string, unknown>;
};

const asArray = (value: unknown, label: string): unknown[] => {
  if (!Array.isArray(value)) throw new Error(`${label} must be an array.`);
  return value;
};

const asSafeString = (value: unknown, label: string): string => {
  if (
    typeof value !== 'string' ||
    value.trim().length === 0 ||
    CONTROL_CHARACTER.test(value)
  ) {
    throw new Error(
      `${label} must be a non-empty string without control characters.`,
    );
  }
  return value;
};

const sameSet = (
  left: ReadonlySet<string>,
  right: ReadonlySet<string>,
): boolean => left.size === right.size && [...left].every((id) => right.has(id));

const parseSkills = (
  value: unknown[],
  scope: string,
  knownTagIds: ReadonlySet<string>,
): ParsedSkill[] => {
  const skillIds = new Set<string>();
  return value.map((candidate, index) => {
    const skill = asRecord(candidate, `${scope}[${index}]`);
    const id = asSafeString(skill.id, `${scope} Skill ID`);
    if (skillIds.has(id)) {
      throw new Error(`Duplicate Skill ID in ${scope}: ${id}.`);
    }
    skillIds.add(id);

    const tagIds = asArray(skill.tagIds, `Skill ${id} tagIds`).map(
      (tagId) => asSafeString(tagId, `Skill ${id} tag ID`),
    );
    if (new Set(tagIds).size !== tagIds.length) {
      throw new Error(`Skill ${id} has a duplicate tag ID.`);
    }
    if (tagIds.length < 2 || tagIds.length > 4) {
      throw new Error(
        `Skill ${id} must have between 2 and 4 tags (received ${tagIds.length}).`,
      );
    }
    const unknownTagId = tagIds.find((tagId) => !knownTagIds.has(tagId));
    if (unknownTagId !== undefined) {
      throw new Error(`Skill ${id} has unknown tag ID ${unknownTagId}.`);
    }
    return { id, tagIds };
  });
};

export const validateLiveInventory = (
  inventory: unknown,
): LiveInventoryValidation => {
  const root = asRecord(inventory, 'Inventory');
  const tagValues = asArray(root.tags, 'Inventory tags');
  const skillValues = asArray(root.skills, 'Inventory skills');
  const scan = asRecord(root.scan, 'Inventory scan');
  const scanSkillValues = asArray(scan.skills, 'Inventory scan skills');
  const rootValues = asArray(scan.roots, 'Inventory scan roots');

  const tagNames = new Map<string, string>();
  for (const [index, candidate] of tagValues.entries()) {
    const tag = asRecord(candidate, `Inventory tags[${index}]`);
    const id = asSafeString(tag.id, 'Inventory tag ID');
    const name = asSafeString(tag.name, 'Inventory tag name');
    if (tagNames.has(id)) throw new Error(`Duplicate tag ID: ${id}.`);
    tagNames.set(id, name);
  }
  if (tagNames.size < 20 || tagNames.size > 30) {
    throw new Error(
      `Tag catalog size must be between 20 and 30 (received ${tagNames.size}).`,
    );
  }

  const knownTagIds = new Set(tagNames.keys());
  const skills = parseSkills(skillValues, 'Inventory skills', knownTagIds);
  const scanSkills = parseSkills(
    scanSkillValues,
    'Inventory scan skills',
    knownTagIds,
  );
  const rootSkillIds = new Set<string>();
  for (const [index, candidate] of rootValues.entries()) {
    const scanRoot = asRecord(candidate, `Inventory scan roots[${index}]`);
    const ids = asArray(
      scanRoot.skillIds,
      `Inventory scan roots[${index}].skillIds`,
    ).map((id) => asSafeString(id, 'Inventory root Skill ID'));
    if (new Set(ids).size !== ids.length) {
      throw new Error(`Duplicate Skill ID in Inventory scan roots[${index}].`);
    }
    for (const id of ids) rootSkillIds.add(id);
  }

  const inventorySkillIds = new Set(skills.map(({ id }) => id));
  const scanSkillIds = new Set(scanSkills.map(({ id }) => id));
  if (
    !sameSet(inventorySkillIds, scanSkillIds) ||
    !sameSet(inventorySkillIds, rootSkillIds)
  ) {
    throw new Error(
      'Inventory Skill coverage must match scan Skills and root Skill IDs.',
    );
  }

  return {
    lines: skills.map(({ id, tagIds }) =>
      `${id}\t${tagIds.map((tagId) => tagNames.get(tagId)!).join('、')}`,
    ),
    skillCount: skills.length,
    tagCount: tagNames.size,
  };
};

const defaultFetch: InventoryFetch = async (url, init) => fetch(url, init);

export const fetchLiveInventory = async (
  fetchInventory: InventoryFetch = defaultFetch,
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<LiveInventoryValidation> => {
  const signal = AbortSignal.timeout(timeoutMs);
  let response: InventoryHttpResponse;
  try {
    response = await fetchInventory(LIVE_INVENTORY_URL, {
      headers: { Accept: 'application/json' },
      signal,
    });
  } catch {
    if (signal.aborted) throw new Error('Inventory request timed out.');
    throw new Error('Inventory request failed.');
  }
  if (!response.ok) {
    throw new Error(`Inventory request failed with HTTP ${response.status}.`);
  }

  let inventory: unknown;
  try {
    inventory = await response.json();
  } catch {
    throw new Error('Inventory response contained invalid JSON.');
  }
  return validateLiveInventory(inventory);
};

export const runLiveTagValidation = async (): Promise<void> => {
  const result = await fetchLiveInventory();
  for (const line of result.lines) console.log(line);
  console.log(`skills=${result.skillCount}\ttags=${result.tagCount}`);
};

const startedDirectly =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (startedDirectly) {
  void runLiveTagValidation().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : 'Unknown error.';
    console.error(`Live tag validation failed: ${message}`);
    process.exitCode = 1;
  });
}

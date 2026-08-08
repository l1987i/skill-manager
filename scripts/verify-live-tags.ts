import { pathToFileURL } from 'node:url';

import type { InventoryResponse } from '../src/shared/types.js';

const LIVE_INVENTORY_URL = 'http://127.0.0.1:43127/api/inventory';

export interface LiveInventoryValidation {
  lines: string[];
  skillCount: number;
  tagCount: number;
}

export const validateLiveInventory = (
  inventory: InventoryResponse,
): LiveInventoryValidation => {
  if (inventory.tags.length < 20 || inventory.tags.length > 30) {
    throw new Error(
      `Tag catalog size must be between 20 and 30 (received ${inventory.tags.length}).`,
    );
  }

  const tagNames = new Map(inventory.tags.map((tag) => [tag.id, tag.name]));
  const lines = inventory.skills.map((skill) => {
    if (skill.tagIds.length < 2 || skill.tagIds.length > 4) {
      throw new Error(
        `Skill ${skill.id} must have between 2 and 4 tags (received ${skill.tagIds.length}).`,
      );
    }

    const names = skill.tagIds.map((tagId) => {
      const name = tagNames.get(tagId);
      if (name === undefined) {
        throw new Error(`Skill ${skill.id} has unknown tag ID ${tagId}.`);
      }
      return name;
    });
    return `${skill.id}\t${names.join('、')}`;
  });

  return {
    lines,
    skillCount: inventory.skills.length,
    tagCount: inventory.tags.length,
  };
};

export const runLiveTagValidation = async (): Promise<void> => {
  const response = await fetch(LIVE_INVENTORY_URL, {
    headers: { Accept: 'application/json' },
  });
  if (!response.ok) {
    throw new Error(`Inventory request failed with HTTP ${response.status}.`);
  }

  const inventory = (await response.json()) as InventoryResponse;
  const result = validateLiveInventory(inventory);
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

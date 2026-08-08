import { mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import type { ScanRootDescriptor } from '../../src/server/scanner.js';

export const E2E_RUNTIME = path.resolve('test-results', 'e2e-runtime');
export const E2E_DATA_DIRECTORY = path.join(E2E_RUNTIME, 'data');
export const E2E_SCREENSHOT_DIRECTORY = path.resolve(
  'test-results',
  'screenshots',
);
export const E2E_ROOTS: ScanRootDescriptor[] = [
  { kind: 'codex', path: path.join(E2E_RUNTIME, 'codex') },
  { kind: 'agents', path: path.join(E2E_RUNTIME, 'agents') },
  { kind: 'cc-switch', path: path.join(E2E_RUNTIME, 'cc-switch') },
  { kind: 'plugin', path: path.join(E2E_RUNTIME, 'plugin') },
  { kind: 'custom', path: path.join(E2E_RUNTIME, 'custom') },
];

const writeSkill = async (
  root: string,
  directoryName: string,
  skillMarkdown: string,
  openAiYaml?: string,
): Promise<void> => {
  const skillDirectory = path.join(root, directoryName);
  await mkdir(skillDirectory, { recursive: true });
  await writeFile(path.join(skillDirectory, 'SKILL.md'), skillMarkdown);
  if (openAiYaml !== undefined) {
    const agentsDirectory = path.join(skillDirectory, 'agents');
    await mkdir(agentsDirectory, { recursive: true });
    await writeFile(path.join(agentsDirectory, 'openai.yaml'), openAiYaml);
  }
};

const sharedSkill = `---
name: shared-workflow
description: nebula-description searchable duplicate workflow for product design, user research, research analysis, and writing.
---
`;
const sharedOpenAi = `interface:
  display_name: Shared Workflow Studio
  short_description: nebula-description searchable duplicate workflow for product design, user research, and research analysis.
  default_prompt: orchestrate-nebula with the authored shared workflow prompt.
`;

export const createE2eFixture = async (): Promise<void> => {
  await rm(E2E_RUNTIME, { recursive: true, force: true });
  await mkdir(E2E_DATA_DIRECTORY, { recursive: true });
  await mkdir(E2E_SCREENSHOT_DIRECTORY, { recursive: true });

  await Promise.all([
    writeSkill(E2E_ROOTS[0]!.path, 'shared-workflow', sharedSkill, sharedOpenAi),
    writeSkill(E2E_ROOTS[1]!.path, 'shared-workflow', sharedSkill, sharedOpenAi),
    writeSkill(E2E_ROOTS[2]!.path, 'shared-workflow', sharedSkill, sharedOpenAi),
    writeSkill(E2E_ROOTS[3]!.path, 'shared-workflow', sharedSkill, sharedOpenAi),
    writeSkill(E2E_ROOTS[4]!.path, 'shared-workflow', sharedSkill, sharedOpenAi),
    writeSkill(
      E2E_ROOTS[0]!.path,
      'generated-helper',
      `---
name: generated-helper
description: Generates a suggested prompt for routine work.
---
`,
    ),
    writeSkill(
      E2E_ROOTS[1]!.path,
      'malformed-warning',
      `---
name: malformed-warning
description: This frontmatter intentionally has no closing delimiter.
`,
    ),
    writeSkill(
      E2E_ROOTS[0]!.path,
      'layout-verification-with-a-very-long-directory-name-that-must-never-expand-the-page-width',
      `---
name: layout-verification-canonical-name-with-an-extremely-long-unbroken-segment-abcdefghijklmnopqrstuvwxyz0123456789
description: longest-description-search A deliberately long description with SupercalifragilisticexpialidociousRepeatedWithoutWhitespace0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ to verify truncation and wrapping at every supported viewport.
---
`,
      `interface:
  display_name: Layout Verification Title With A Very Long Name That Must Truncate Without Moving Controls
  short_description: longest-description-search with a very long interface description that remains readable on narrow screens.
  default_prompt: "longest-prompt-search ${'A'.repeat(420)}"
`,
    ),
  ]);

  await symlink(
    E2E_DATA_DIRECTORY,
    path.join(E2E_ROOTS[0]!.path, 'escaped-data-link'),
    'dir',
  );
};

const startedDirectly =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (startedDirectly) await createE2eFixture();

import { execFile } from 'node:child_process';
import {
  access,
  chmod,
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rename,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

import { describe, expect, it } from 'vitest';

const execFileAsync = promisify(execFile);
const repositoryRoot = process.cwd();
const currentUid = process.getuid?.();
if (currentUid === undefined) {
  throw new Error('Service script tests require macOS or another POSIX platform.');
}
const installScript = path.join(repositoryRoot, 'scripts/install-service.sh');
const uninstallScript = path.join(repositoryRoot, 'scripts/uninstall-service.sh');
const taskMessage = path.join(
  repositoryRoot,
  'docs/skill-manager-task-message.md',
);

interface Fixture {
  appSupportDirectory: string;
  callsPath: string;
  fakeBin: string;
  homeDirectory: string;
  installPath: string;
  launchAgentsDirectory: string;
  launchStatePath: string;
  plistPath: string;
  projectRoot: string;
  uninstallPath: string;
}

const exists = async (filePath: string): Promise<boolean> => {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
};

const makeExecutable = async (filePath: string, contents: string) => {
  await writeFile(filePath, contents, { mode: 0o755 });
  await chmod(filePath, 0o755);
};

const makeFixture = async (): Promise<Fixture> => {
  const temporaryRoot = await mkdtemp(
    path.join(os.tmpdir(), 'skill manager service tests '),
  );
  const projectRoot = path.join(temporaryRoot, 'project <& with spaces');
  const homeDirectory = path.join(temporaryRoot, 'home <& with spaces');
  const scriptsDirectory = path.join(projectRoot, 'scripts');
  const fakeBin = path.join(temporaryRoot, 'fake bin');
  const callsPath = path.join(temporaryRoot, 'calls.log');
  const launchStatePath = path.join(temporaryRoot, 'launch-state');
  const installPath = path.join(scriptsDirectory, 'install-service.sh');
  const uninstallPath = path.join(scriptsDirectory, 'uninstall-service.sh');

  await mkdir(path.join(projectRoot, 'dist/server'), { recursive: true });
  await mkdir(scriptsDirectory, { recursive: true });
  await mkdir(fakeBin, { recursive: true });
  await mkdir(homeDirectory, { recursive: true });
  await writeFile(path.join(projectRoot, 'dist/server/index.js'), '// built\n');
  await writeFile(installPath, await readFile(installScript, 'utf8'));
  await writeFile(uninstallPath, await readFile(uninstallScript, 'utf8'));
  await chmod(installPath, 0o755);
  await chmod(uninstallPath, 0o755);

  await makeExecutable(
    path.join(fakeBin, 'node'),
    `#!/bin/bash
if [[ "\${1:-}" == "--version" ]]; then
  printf '%s\\n' "\${FAKE_NODE_VERSION:-v22.12.0}"
  exit 0
fi
exec "$REAL_NODE" "$@"
`,
  );
  await makeExecutable(
    path.join(fakeBin, 'npm'),
    `#!/bin/bash
printf 'npm' >> "$CALLS_PATH"
printf ' <%s>' "$@" >> "$CALLS_PATH"
printf '\\n' >> "$CALLS_PATH"
if [[ "\${1:-}" == 'ci' && "\${FAKE_NPM_CI_FAIL:-0}" == '1' ]]; then exit 71; fi
if [[ "\${1:-}" == 'run' && "\${2:-}" == 'build' ]]; then
  if [[ "\${FAKE_NPM_BUILD_FAIL:-0}" == '1' ]]; then exit 72; fi
  if [[ "\${FAKE_REMOVE_DIST:-0}" == '1' ]]; then rm -f "$PWD/dist/server/index.js"; fi
fi
`,
  );
  await makeExecutable(
    path.join(fakeBin, 'launchctl'),
    `#!/bin/bash
set -u
printf 'launchctl' >> "$CALLS_PATH"
printf ' <%s>' "$@" >> "$CALLS_PATH"
printf '\\n' >> "$CALLS_PATH"

maybe_swap_plist() {
  if [[ -n "\${FAKE_SWAP_SOURCE:-}" && -n "\${FAKE_SWAP_DONE:-}" &&
        ! -e "$FAKE_SWAP_DONE" ]]; then
    rm -f -- "$PLIST_UNDER_TEST"
    cp -- "$FAKE_SWAP_SOURCE" "$PLIST_UNDER_TEST"
    touch "$FAKE_SWAP_DONE"
  fi
}

consume_failure() {
  local counter_path="\${1:-}"
  if [[ -n "$counter_path" && -f "$counter_path" ]]; then
    local remaining
    remaining="$(<"$counter_path")"
    if (( remaining > 0 )); then
      printf '%s\\n' "$((remaining - 1))" > "$counter_path"
      return 0
    fi
  fi
  return 1
}

case "\${1:-}" in
  print)
    maybe_swap_plist
    if [[ "\${FAKE_LAUNCH_PRINT_FAIL:-0}" == '1' ]]; then exit 75; fi
    [[ -f "$LAUNCH_STATE_PATH" ]] && exit 0
    exit 113
    ;;
  bootout)
    maybe_swap_plist
    if [[ "\${FAKE_LAUNCH_BOOTOUT_FAIL:-0}" == '1' ]]; then exit 76; fi
    if [[ -f "$LAUNCH_STATE_PATH" ]]; then rm -f "$LAUNCH_STATE_PATH"; exit 0; fi
    exit 113
    ;;
  bootstrap)
    if [[ "\${FAKE_LAUNCH_BOOTSTRAP_FAIL:-0}" == '1' ]] ||
       consume_failure "\${FAKE_LAUNCH_BOOTSTRAP_FAILURES_PATH:-}"; then
      exit 77
    fi
    [[ -f "\${3:-}" ]] || exit 78
    [[ ! -f "$LAUNCH_STATE_PATH" ]] || exit 82
    printf 'loaded\\n' > "$LAUNCH_STATE_PATH"
    ;;
  kickstart)
    if [[ "\${FAKE_LAUNCH_KICKSTART_FAIL:-0}" == '1' ]]; then exit 79; fi
    [[ -f "$LAUNCH_STATE_PATH" ]] || exit 80
    ;;
  *) exit 81 ;;
esac
`,
  );
  await makeExecutable(
    path.join(fakeBin, 'curl'),
    `#!/bin/bash
printf 'curl' >> "$CALLS_PATH"
printf ' <%s>' "$@" >> "$CALLS_PATH"
printf '\\n' >> "$CALLS_PATH"
if [[ "\${FAKE_CURL_EXIT:-0}" != '0' ]]; then exit "$FAKE_CURL_EXIT"; fi
if [[ -n "\${FAKE_CURL_BODY+x}" ]]; then
  printf '%s' "$FAKE_CURL_BODY"
else
  printf '%s' '{"service":"codex-skill-manager","status":"ok"}'
fi
`,
  );

  const launchAgentsDirectory = path.join(homeDirectory, 'Library/LaunchAgents');
  return {
    appSupportDirectory: path.join(
      homeDirectory,
      'Library/Application Support/Codex Skill Manager',
    ),
    callsPath,
    fakeBin,
    homeDirectory,
    installPath,
    launchAgentsDirectory,
    launchStatePath,
    plistPath: path.join(
      launchAgentsDirectory,
      'com.openai.codex-skill-manager.plist',
    ),
    projectRoot,
    uninstallPath,
  };
};

const runScript = async (
  fixture: Fixture,
  scriptPath: string,
  args: string[] = [],
  environment: Record<string, string> = {},
) => {
  try {
    const result = await execFileAsync(scriptPath, args, {
      cwd: fixture.projectRoot,
      env: {
        ...process.env,
        ...environment,
        CALLS_PATH: fixture.callsPath,
        HOME: fixture.homeDirectory,
        LAUNCH_STATE_PATH: fixture.launchStatePath,
        PATH: `${fixture.fakeBin}:/usr/bin:/bin:/usr/sbin:/sbin`,
        PLIST_UNDER_TEST: fixture.plistPath,
        REAL_NODE: process.execPath,
        SKILL_MANAGER_TEST_HEALTH_ATTEMPTS: '2',
        SKILL_MANAGER_TEST_HEALTH_INTERVAL: '0',
      },
    });
    return { ...result, exitCode: 0 };
  } catch (error) {
    const failure = error as Error & {
      code: number;
      stderr: string;
      stdout: string;
    };
    return {
      exitCode: failure.code,
      stderr: failure.stderr,
      stdout: failure.stdout,
    };
  }
};

const readPlist = async (plistPath: string): Promise<Record<string, unknown>> => {
  const { stdout } = await execFileAsync('/usr/bin/plutil', [
    '-convert',
    'json',
    '-o',
    '-',
    plistPath,
  ]);
  return JSON.parse(stdout) as Record<string, unknown>;
};

const writeUnrelatedPlist = async (plistPath: string): Promise<string> => {
  await execFileAsync('/usr/bin/plutil', ['-create', 'xml1', plistPath]);
  await execFileAsync('/usr/bin/plutil', [
    '-insert',
    'Label',
    '-string',
    'org.example.keep-me',
    plistPath,
  ]);
  await execFileAsync('/usr/bin/plutil', [
    '-insert',
    'ProgramArguments',
    '-array',
    plistPath,
  ]);
  await execFileAsync('/usr/bin/plutil', [
    '-insert',
    'ProgramArguments.0',
    '-string',
    '/usr/bin/true',
    plistPath,
  ]);
  return readFile(plistPath, 'utf8');
};

describe('service script contracts', () => {
  it('keeps installation deterministic and scoped to the manager service', async () => {
    const [install, uninstall, installMode, uninstallMode] = await Promise.all([
      readFile(installScript, 'utf8'),
      readFile(uninstallScript, 'utf8'),
      stat(installScript),
      stat(uninstallScript),
    ]);

    expect(installMode.mode & 0o111).not.toBe(0);
    expect(uninstallMode.mode & 0o111).not.toBe(0);
    expect(install).toContain('set -euo pipefail');
    expect(uninstall).toContain('set -euo pipefail');
    expect(install).toContain('com.openai.codex-skill-manager');
    expect(uninstall).toContain('com.openai.codex-skill-manager');
    expect(install).toContain('43127');
    expect(install).toContain('LIBRARY_DIRECTORY="$REAL_HOME/Library"');
    expect(install).toContain('LAUNCH_AGENTS_DIRECTORY="$LIBRARY_DIRECTORY/LaunchAgents"');
    expect(install).toContain('APPLICATION_SUPPORT_PARENT="$LIBRARY_DIRECTORY/Application Support"');
    expect(install).toContain('APP_SUPPORT_DIRECTORY="$APPLICATION_SUPPORT_PARENT/Codex Skill Manager"');
    expect(install).toContain('plutil');
    expect(install).toContain('npm ci');
    expect(install).toContain('npm run build');
    expect(install).toContain('dist/server/index.js');
    expect(install).toContain('/api/health');
    expect(install).toContain("${SKILL_MANAGER_TEST_HEALTH_ATTEMPTS:-30}");
    expect(install).toContain("${SKILL_MANAGER_TEST_HEALTH_INTERVAL:-0.2}");
    expect(install).toMatch(/launchctl bootstrap/);
    expect(install).toMatch(/launchctl bootout/);
    expect(install).toContain('gui/$UID');
    expect(uninstall).toContain('launchctl bootout');
    expect(uninstall).toContain('gui/$UID');
    expect(`${install}\n${uninstall}`).not.toMatch(/\bsudo\b/);
    expect(`${install}\n${uninstall}`).not.toMatch(/\$RANDOM|shuf|random port/i);
    expect(uninstall).not.toMatch(/\.codex\/skills|\.agents\/skills|\.cc-switch\/skills/);
  });

  it('contains the exact concise pinned-task message', async () => {
    await expect(readFile(taskMessage, 'utf8')).resolves.toBe(
      '# Skill 管理器\n\n' +
        '[打开 Skill 管理器](http://127.0.0.1:43127/)\n\n' +
        '分类、搜索和管理本机已安装 Skill。\n\n' +
        '恢复：在项目目录运行 `./scripts/install-service.sh`。\n',
    );
  });
});

describe('install-service.sh', () => {
  it('builds and atomically installs a valid owner-only LaunchAgent without a protected project working directory', async () => {
    const fixture = await makeFixture();
    const result = await runScript(fixture, fixture.installPath);

    expect(result.exitCode, result.stderr).toBe(0);
    await expect(
      execFileAsync('/usr/bin/plutil', ['-lint', fixture.plistPath]),
    ).resolves.toMatchObject({ stderr: '' });

    const plist = await readPlist(fixture.plistPath);
    const resolvedProjectRoot = await realpath(fixture.projectRoot);
    const resolvedHomeDirectory = await realpath(fixture.homeDirectory);
    const resolvedAppSupportDirectory = path.join(
      resolvedHomeDirectory,
      'Library/Application Support/Codex Skill Manager',
    );
    const fakeNode = path.join(path.dirname(fixture.callsPath), 'fake bin/node');
    expect(plist).toMatchObject({
      KeepAlive: { SuccessfulExit: false },
      Label: 'com.openai.codex-skill-manager',
      ProgramArguments: [
        fakeNode,
        path.join(resolvedProjectRoot, 'dist/server/index.js'),
      ],
      RunAtLoad: true,
      StandardErrorPath: path.join(
        resolvedAppSupportDirectory,
        'service.err.log',
      ),
      StandardOutPath: path.join(
        resolvedAppSupportDirectory,
        'service.out.log',
      ),
    });
    expect(plist).not.toHaveProperty('EnvironmentVariables');
    expect(plist).not.toHaveProperty('WorkingDirectory');
    expect((await stat(fixture.appSupportDirectory)).mode & 0o777).toBe(0o700);
    expect((await stat(fixture.plistPath)).mode & 0o777).toBe(0o600);

    const calls = await readFile(fixture.callsPath, 'utf8');
    expect(calls).toContain('npm <ci>');
    expect(calls).toContain('npm <run> <build>');
    expect(calls).toContain(`launchctl <bootstrap> <gui/${currentUid}>`);
    expect(calls).toContain(
      `launchctl <kickstart> <-k> <gui/${currentUid}/com.openai.codex-skill-manager>`,
    );
    expect(calls).toContain(
      'curl <--fail> <--silent> <--show-error> <--max-time> <1> <http://127.0.0.1:43127/api/health>',
    );
    expect(JSON.stringify(plist)).not.toMatch(/token|secret/i);
  });

  it('replaces only its own existing plist and boots out the prior service', async () => {
    const fixture = await makeFixture();
    expect((await runScript(fixture, fixture.installPath)).exitCode).toBe(0);
    await writeFile(fixture.callsPath, '');

    const result = await runScript(fixture, fixture.installPath);
    const calls = await readFile(fixture.callsPath, 'utf8');

    expect(result.exitCode, result.stderr).toBe(0);
    expect(calls).toContain(
      `launchctl <bootout> <gui/${currentUid}/com.openai.codex-skill-manager>`,
    );
    expect(calls).toContain(`launchctl <bootstrap> <gui/${currentUid}>`);
  });

  it('refuses to overwrite an unrelated valid plist at the fixed path', async () => {
    const fixture = await makeFixture();
    await mkdir(fixture.launchAgentsDirectory, { recursive: true });
    const unrelated = await writeUnrelatedPlist(fixture.plistPath);

    const result = await runScript(fixture, fixture.installPath);

    expect(result.exitCode).not.toBe(0);
    expect(result.stderr).toMatch(/refus|unrelated|owned|管理器|覆盖/i);
    expect(await readFile(fixture.plistPath, 'utf8')).toBe(unrelated);
    expect(await exists(fixture.callsPath)).toBe(false);
  });

  it('refuses to overwrite a corrupt plist at the fixed path', async () => {
    const fixture = await makeFixture();
    await mkdir(fixture.launchAgentsDirectory, { recursive: true });
    await writeFile(fixture.plistPath, 'not a plist');

    const result = await runScript(fixture, fixture.installPath);

    expect(result.exitCode).not.toBe(0);
    expect(result.stderr).toMatch(/损坏|corrupt/i);
    expect(await readFile(fixture.plistPath, 'utf8')).toBe('not a plist');
    expect(await exists(fixture.callsPath)).toBe(false);
  });

  it('rejects Node versions below 22.12 before dependency installation', async () => {
    const fixture = await makeFixture();

    const result = await runScript(fixture, fixture.installPath, [], {
      FAKE_NODE_VERSION: 'v22.11.9',
    });

    expect(result.exitCode).not.toBe(0);
    expect(result.stderr).toContain('22.12');
    expect(await exists(fixture.callsPath)).toBe(false);
    expect(await exists(fixture.plistPath)).toBe(false);
  });

  it.each([
    ['npm ci', { FAKE_NPM_CI_FAIL: '1' }],
    ['npm run build', { FAKE_NPM_BUILD_FAIL: '1' }],
  ])('%s failure aborts before publishing a plist', async (_name, environment) => {
    const fixture = await makeFixture();

    const result = await runScript(
      fixture,
      fixture.installPath,
      [],
      environment,
    );

    expect(result.exitCode).not.toBe(0);
    expect(await exists(fixture.plistPath)).toBe(false);
    expect(await exists(fixture.launchStatePath)).toBe(false);
  });

  it('rejects a missing server artifact after a successful fake build', async () => {
    const fixture = await makeFixture();

    const result = await runScript(fixture, fixture.installPath, [], {
      FAKE_REMOVE_DIST: '1',
    });

    expect(result.exitCode).not.toBe(0);
    expect(result.stderr).toMatch(/构建产物|dist\/server\/index\.js/);
    expect(await exists(fixture.plistPath)).toBe(false);
  });

  it('builds before acquiring the manager lock and refuses lock contention', async () => {
    const fixture = await makeFixture();
    const lockPath = path.join(
      fixture.launchAgentsDirectory,
      '.com.openai.codex-skill-manager.lock',
    );
    await mkdir(lockPath, { recursive: true });

    const result = await runScript(fixture, fixture.installPath);

    expect(result.exitCode).not.toBe(0);
    expect(await readFile(fixture.callsPath, 'utf8')).toContain('npm <run> <build>');
    expect(await exists(fixture.plistPath)).toBe(false);
    expect(await exists(lockPath)).toBe(true);
  });

  it('aborts an update before replacement when launchd state cannot be read', async () => {
    const fixture = await makeFixture();
    expect((await runScript(fixture, fixture.installPath)).exitCode).toBe(0);
    const priorPlist = await readFile(fixture.plistPath, 'utf8');

    const result = await runScript(fixture, fixture.installPath, [], {
      FAKE_LAUNCH_PRINT_FAIL: '1',
    });

    expect(result.exitCode).not.toBe(0);
    expect(await readFile(fixture.plistPath, 'utf8')).toBe(priorPlist);
    expect(await exists(fixture.launchStatePath)).toBe(true);
  });

  it('aborts an update before replacement when the loaded job cannot be booted out', async () => {
    const fixture = await makeFixture();
    expect((await runScript(fixture, fixture.installPath)).exitCode).toBe(0);
    const priorPlist = await readFile(fixture.plistPath, 'utf8');

    const result = await runScript(fixture, fixture.installPath, [], {
      FAKE_LAUNCH_BOOTOUT_FAIL: '1',
    });

    expect(result.exitCode).not.toBe(0);
    expect(await readFile(fixture.plistPath, 'utf8')).toBe(priorPlist);
    expect(await exists(fixture.launchStatePath)).toBe(true);
  });

  it('rolls a fresh install back when bootstrap fails', async () => {
    const fixture = await makeFixture();

    const result = await runScript(fixture, fixture.installPath, [], {
      FAKE_LAUNCH_BOOTSTRAP_FAIL: '1',
    });

    expect(result.exitCode).not.toBe(0);
    expect(await exists(fixture.plistPath)).toBe(false);
    expect(await exists(fixture.launchStatePath)).toBe(false);
    expect(await exists(fixture.appSupportDirectory)).toBe(true);
  });

  it('rolls a fresh install back when kickstart fails', async () => {
    const fixture = await makeFixture();

    const result = await runScript(fixture, fixture.installPath, [], {
      FAKE_LAUNCH_KICKSTART_FAIL: '1',
    });

    expect(result.exitCode).not.toBe(0);
    expect(await exists(fixture.plistPath)).toBe(false);
    expect(await exists(fixture.launchStatePath)).toBe(false);
  });

  it('restores the prior owned plist and loaded job when an update bootstrap fails once', async () => {
    const fixture = await makeFixture();
    expect((await runScript(fixture, fixture.installPath)).exitCode).toBe(0);
    await execFileAsync('/usr/bin/plutil', [
      '-insert',
      'PriorRevision',
      '-string',
      'keep-me',
      fixture.plistPath,
    ]);
    const priorPlist = await readFile(fixture.plistPath, 'utf8');
    const failuresPath = path.join(path.dirname(fixture.callsPath), 'failures');
    await writeFile(failuresPath, '1\n');

    const result = await runScript(fixture, fixture.installPath, [], {
      FAKE_LAUNCH_BOOTSTRAP_FAILURES_PATH: failuresPath,
    });

    expect(result.exitCode).not.toBe(0);
    expect(await readFile(fixture.plistPath, 'utf8')).toBe(priorPlist);
    expect(await exists(fixture.launchStatePath)).toBe(true);
  });

  it.each([
    ['another local service', { FAKE_CURL_BODY: '{"status":"ok","service":"other"}' }],
    ['an unavailable endpoint', { FAKE_CURL_EXIT: '7' }],
  ])('rejects health from %s and rolls the fresh install back', async (_name, environment) => {
    const fixture = await makeFixture();

    const result = await runScript(
      fixture,
      fixture.installPath,
      [],
      environment,
    );

    expect(result.exitCode).not.toBe(0);
    expect(await exists(fixture.plistPath)).toBe(false);
    expect(await exists(fixture.launchStatePath)).toBe(false);
  }, 15_000);

  it('detects an owned plist inode swap before update replacement', async () => {
    const fixture = await makeFixture();
    expect((await runScript(fixture, fixture.installPath)).exitCode).toBe(0);
    const swapSource = path.join(path.dirname(fixture.callsPath), 'swap.plist');
    const swapDone = path.join(path.dirname(fixture.callsPath), 'swap.done');
    await copyFile(fixture.plistPath, swapSource);

    const result = await runScript(fixture, fixture.installPath, [], {
      FAKE_SWAP_DONE: swapDone,
      FAKE_SWAP_SOURCE: swapSource,
    });

    expect(result.exitCode).not.toBe(0);
    expect(await exists(fixture.plistPath)).toBe(true);
    expect(await readFile(fixture.plistPath, 'utf8')).toBe(
      await readFile(swapSource, 'utf8'),
    );
  });

  it.each(['LaunchAgents', 'Application Support', 'manager directory'])(
    'rejects a symlinked real-home %s boundary without touching its target',
    async (boundary) => {
      const fixture = await makeFixture();
      const outside = path.join(
        path.dirname(fixture.callsPath),
        `outside ${boundary}`,
      );
      const sentinel = path.join(outside, 'sentinel');
      await mkdir(outside, { recursive: true });
      await writeFile(sentinel, 'safe');
      await mkdir(path.join(fixture.homeDirectory, 'Library'), {
        recursive: true,
      });

      if (boundary === 'LaunchAgents') {
        await symlink(outside, fixture.launchAgentsDirectory, 'dir');
      } else if (boundary === 'Application Support') {
        await symlink(
          outside,
          path.join(fixture.homeDirectory, 'Library/Application Support'),
          'dir',
        );
      } else {
        await mkdir(
          path.join(fixture.homeDirectory, 'Library/Application Support'),
          { recursive: true },
        );
        await symlink(outside, fixture.appSupportDirectory, 'dir');
      }

      const result = await runScript(fixture, fixture.installPath);

      expect(result.exitCode).not.toBe(0);
      expect(await readFile(sentinel, 'utf8')).toBe('safe');
      expect(await exists(path.join(outside, 'com.openai.codex-skill-manager.plist'))).toBe(false);
    },
  );

  it('rejects a symlinked plist without replacing it or stopping the job', async () => {
    const fixture = await makeFixture();
    expect((await runScript(fixture, fixture.installPath)).exitCode).toBe(0);
    const outsidePlist = path.join(path.dirname(fixture.callsPath), 'outside.plist');
    await rename(fixture.plistPath, outsidePlist);
    await symlink(outsidePlist, fixture.plistPath);

    const result = await runScript(fixture, fixture.installPath);

    expect(result.exitCode).not.toBe(0);
    expect(await exists(fixture.launchStatePath)).toBe(true);
    expect(await readFile(outsidePlist, 'utf8')).toContain(
      'com.openai.codex-skill-manager',
    );
  });
});

describe('uninstall-service.sh', () => {
  it('removes only the service plist and logs by default, preserving user data and credentials', async () => {
    const fixture = await makeFixture();
    expect((await runScript(fixture, fixture.installPath)).exitCode).toBe(0);
    await Promise.all([
      writeFile(path.join(fixture.appSupportDirectory, 'user-data.json'), '{}'),
      writeFile(path.join(fixture.appSupportDirectory, 'config.json'), '{}'),
      writeFile(path.join(fixture.appSupportDirectory, 'auth-token'), 'private'),
      writeFile(path.join(fixture.appSupportDirectory, 'service.out.log'), 'out'),
      writeFile(path.join(fixture.appSupportDirectory, 'service.err.log'), 'err'),
      writeFile(fixture.callsPath, ''),
    ]);

    const result = await runScript(fixture, fixture.uninstallPath);

    expect(result.exitCode, result.stderr).toBe(0);
    expect(await exists(fixture.plistPath)).toBe(false);
    expect(await exists(fixture.appSupportDirectory)).toBe(true);
    expect(await readFile(path.join(fixture.appSupportDirectory, 'user-data.json'), 'utf8')).toBe('{}');
    expect(await readFile(path.join(fixture.appSupportDirectory, 'config.json'), 'utf8')).toBe('{}');
    expect(await readFile(path.join(fixture.appSupportDirectory, 'auth-token'), 'utf8')).toBe('private');
    expect(await exists(path.join(fixture.appSupportDirectory, 'service.out.log'))).toBe(false);
    expect(await exists(path.join(fixture.appSupportDirectory, 'service.err.log'))).toBe(false);
    expect(await readFile(fixture.callsPath, 'utf8')).toContain(
      `launchctl <bootout> <gui/${currentUid}/com.openai.codex-skill-manager>`,
    );

    const repeated = await runScript(fixture, fixture.uninstallPath);
    expect(repeated.exitCode, repeated.stderr).toBe(0);
  });

  it('refuses to remove an unrelated plist at the fixed path', async () => {
    const fixture = await makeFixture();
    await mkdir(fixture.launchAgentsDirectory, { recursive: true });
    const unrelated = await writeUnrelatedPlist(fixture.plistPath);

    const result = await runScript(fixture, fixture.uninstallPath);

    expect(result.exitCode).not.toBe(0);
    expect(result.stderr).toMatch(/归属|拒绝|refus|unrelated|owned/i);
    expect(await readFile(fixture.plistPath, 'utf8')).toBe(unrelated);
    expect(await exists(fixture.callsPath)).toBe(false);
  });

  it('purges exactly the manager application-support directory only with --purge-data', async () => {
    const fixture = await makeFixture();
    expect((await runScript(fixture, fixture.installPath)).exitCode).toBe(0);
    const sibling = path.join(
      fixture.homeDirectory,
      'Library/Application Support/Keep Me',
    );
    await mkdir(sibling, { recursive: true });
    await writeFile(path.join(sibling, 'data'), 'safe');

    const result = await runScript(fixture, fixture.uninstallPath, [
      '--purge-data',
    ]);

    expect(result.exitCode, result.stderr).toBe(0);
    expect(await exists(fixture.appSupportDirectory)).toBe(false);
    expect(await readFile(path.join(sibling, 'data'), 'utf8')).toBe('safe');
    expect(await exists(fixture.projectRoot)).toBe(true);
  });

  it('rejects unknown flags before changing service state', async () => {
    const fixture = await makeFixture();

    const result = await runScript(fixture, fixture.uninstallPath, [
      '--delete-everything',
    ]);

    expect(result.exitCode).not.toBe(0);
    expect(result.stderr).toMatch(/unknown|usage|未知|用法/i);
    expect(await exists(fixture.callsPath)).toBe(false);
    expect(await exists(fixture.launchAgentsDirectory)).toBe(false);
  });

  it('does not mutate files when launchd state cannot be read', async () => {
    const fixture = await makeFixture();
    expect((await runScript(fixture, fixture.installPath)).exitCode).toBe(0);
    await writeFile(path.join(fixture.appSupportDirectory, 'service.out.log'), 'keep');
    const priorPlist = await readFile(fixture.plistPath, 'utf8');

    const result = await runScript(fixture, fixture.uninstallPath, [], {
      FAKE_LAUNCH_PRINT_FAIL: '1',
    });

    expect(result.exitCode).not.toBe(0);
    expect(await readFile(fixture.plistPath, 'utf8')).toBe(priorPlist);
    expect(await readFile(path.join(fixture.appSupportDirectory, 'service.out.log'), 'utf8')).toBe('keep');
    expect(await exists(fixture.launchStatePath)).toBe(true);
  });

  it('does not remove the plist or logs when a loaded job cannot be booted out', async () => {
    const fixture = await makeFixture();
    expect((await runScript(fixture, fixture.installPath)).exitCode).toBe(0);
    await writeFile(path.join(fixture.appSupportDirectory, 'service.err.log'), 'keep');
    const priorPlist = await readFile(fixture.plistPath, 'utf8');

    const result = await runScript(fixture, fixture.uninstallPath, [], {
      FAKE_LAUNCH_BOOTOUT_FAIL: '1',
    });

    expect(result.exitCode).not.toBe(0);
    expect(await readFile(fixture.plistPath, 'utf8')).toBe(priorPlist);
    expect(await readFile(path.join(fixture.appSupportDirectory, 'service.err.log'), 'utf8')).toBe('keep');
    expect(await exists(fixture.launchStatePath)).toBe(true);
  });

  it('detects a plist inode swap before removal and leaves the replacement untouched', async () => {
    const fixture = await makeFixture();
    expect((await runScript(fixture, fixture.installPath)).exitCode).toBe(0);
    const swapSource = path.join(path.dirname(fixture.callsPath), 'swap.plist');
    const swapDone = path.join(path.dirname(fixture.callsPath), 'swap.done');
    await copyFile(fixture.plistPath, swapSource);

    const result = await runScript(fixture, fixture.uninstallPath, [], {
      FAKE_SWAP_DONE: swapDone,
      FAKE_SWAP_SOURCE: swapSource,
    });

    expect(result.exitCode).not.toBe(0);
    expect(await readFile(fixture.plistPath, 'utf8')).toBe(
      await readFile(swapSource, 'utf8'),
    );
  });

  it('rejects purge through a symlinked manager data directory', async () => {
    const fixture = await makeFixture();
    expect((await runScript(fixture, fixture.installPath)).exitCode).toBe(0);
    const outside = path.join(path.dirname(fixture.callsPath), 'outside data');
    await rename(fixture.appSupportDirectory, outside);
    await symlink(outside, fixture.appSupportDirectory, 'dir');
    const sentinel = path.join(outside, 'user-data.json');
    await writeFile(sentinel, '{"safe":true}');

    const result = await runScript(fixture, fixture.uninstallPath, [
      '--purge-data',
    ]);

    expect(result.exitCode).not.toBe(0);
    expect(await readFile(sentinel, 'utf8')).toBe('{"safe":true}');
    expect(await exists(fixture.launchStatePath)).toBe(true);
  });

  it('rejects a symlinked plist before unload or removal', async () => {
    const fixture = await makeFixture();
    expect((await runScript(fixture, fixture.installPath)).exitCode).toBe(0);
    const outsidePlist = path.join(path.dirname(fixture.callsPath), 'outside.plist');
    await rename(fixture.plistPath, outsidePlist);
    await symlink(outsidePlist, fixture.plistPath);

    const result = await runScript(fixture, fixture.uninstallPath);

    expect(result.exitCode).not.toBe(0);
    expect(await exists(fixture.launchStatePath)).toBe(true);
    expect(await exists(outsidePlist)).toBe(true);
  });
});

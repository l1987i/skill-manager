import { execFile } from 'node:child_process';
import {
  access,
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  stat,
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
  homeDirectory: string;
  installPath: string;
  launchAgentsDirectory: string;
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
    '#!/bin/bash\nif [[ "${1:-}" == "--version" ]]; then echo v22.12.0; fi\n',
  );
  await makeExecutable(
    path.join(fakeBin, 'npm'),
    '#!/bin/bash\nprintf "npm" >> "$CALLS_PATH"\nprintf " <%s>" "$@" >> "$CALLS_PATH"\nprintf "\\n" >> "$CALLS_PATH"\n',
  );
  await makeExecutable(
    path.join(fakeBin, 'launchctl'),
    '#!/bin/bash\nprintf "launchctl" >> "$CALLS_PATH"\nprintf " <%s>" "$@" >> "$CALLS_PATH"\nprintf "\\n" >> "$CALLS_PATH"\n',
  );
  await makeExecutable(
    path.join(fakeBin, 'curl'),
    '#!/bin/bash\nprintf "curl" >> "$CALLS_PATH"\nprintf " <%s>" "$@" >> "$CALLS_PATH"\nprintf "\\n" >> "$CALLS_PATH"\nexit "${FAKE_CURL_EXIT:-0}"\n',
  );

  const launchAgentsDirectory = path.join(homeDirectory, 'Library/LaunchAgents');
  return {
    appSupportDirectory: path.join(
      homeDirectory,
      'Library/Application Support/Codex Skill Manager',
    ),
    callsPath,
    homeDirectory,
    installPath,
    launchAgentsDirectory,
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
) => {
  const fakeBin = path.join(path.dirname(fixture.callsPath), 'fake bin');
  try {
    const result = await execFileAsync(scriptPath, args, {
      cwd: fixture.projectRoot,
      env: {
        ...process.env,
        CALLS_PATH: fixture.callsPath,
        HOME: fixture.homeDirectory,
        PATH: `${fakeBin}:/usr/bin:/bin:/usr/sbin:/sbin`,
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
    expect(install).toContain('Library/LaunchAgents');
    expect(install).toContain('Library/Application Support/Codex Skill Manager');
    expect(install).toContain('plutil');
    expect(install).toContain('npm ci');
    expect(install).toContain('npm run build');
    expect(install).toContain('dist/server/index.js');
    expect(install).toContain('/api/health');
    expect(install).toContain('for _attempt in {1..30}');
    expect(install).toContain('sleep 0.2');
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
  it('builds and atomically installs a valid owner-only LaunchAgent from paths with spaces', async () => {
    const fixture = await makeFixture();
    const result = await runScript(fixture, fixture.installPath);

    expect(result.exitCode, result.stderr).toBe(0);
    await expect(
      execFileAsync('/usr/bin/plutil', ['-lint', fixture.plistPath]),
    ).resolves.toMatchObject({ stderr: '' });

    const plist = await readPlist(fixture.plistPath);
    const resolvedProjectRoot = await realpath(fixture.projectRoot);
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
        fixture.appSupportDirectory,
        'service.err.log',
      ),
      StandardOutPath: path.join(
        fixture.appSupportDirectory,
        'service.out.log',
      ),
      WorkingDirectory: resolvedProjectRoot,
    });
    expect(plist).not.toHaveProperty('EnvironmentVariables');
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
});

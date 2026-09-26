import { timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

import express, { type NextFunction, type Request, type Response } from 'express';

import type {
  InventoryResponse,
  MutationErrorResponse,
  ScanSnapshot,
  SkillRecord,
  UpdateSkillStateRequest,
  UserData,
  UsageResponse,
} from '../shared/types.js';
import { scanRoots, type ScanRootDescriptor } from './scanner.js';
import { SkillInstallError } from './installer.js';
import { StoreError, UserStore } from './store.js';
import { PRODUCTION_PORT } from './config.js';

export interface AppDependencies {
  token: string;
  port?: number;
  roots: ScanRootDescriptor[];
  store: UserStore;
  scan?: (roots: ScanRootDescriptor[]) => Promise<ScanSnapshot>;
  staticClientPath?: string;
  logger?: Pick<Console, 'info' | 'warn' | 'error'>;
  clock?: () => Date;
  remoteAddress?: (request: Request) => string | undefined;
  usage?: (skills: readonly SkillRecord[]) => Promise<UsageResponse>;
  installSkill?: (request: {
    url: string;
    installedCanonicalNames: string[];
  }) => Promise<{ canonicalName: string }>;
}

const errorBody = (code: string, message: string): MutationErrorResponse => ({
  error: { code, message },
});

const tokenMatches = (expected: string, supplied: string | undefined): boolean => {
  if (supplied === undefined) return false;
  const expectedBuffer = Buffer.from(expected);
  const suppliedBuffer = Buffer.from(supplied);
  return (
    expectedBuffer.length === suppliedBuffer.length &&
    timingSafeEqual(expectedBuffer, suppliedBuffer)
  );
};

export const isLoopbackAddress = (address: string | undefined): boolean =>
  address === '127.0.0.1' ||
  address === '::1' ||
  address === '::ffff:127.0.0.1';

const localHostname = (hostname: string): boolean => {
  const normalized = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  return normalized === 'localhost' || isLoopbackAddress(normalized);
};

const hasLocalHostHeader = (host: string | undefined): boolean => {
  if (host === undefined) return false;
  try {
    return localHostname(new URL(`http://${host}`).hostname);
  } catch {
    return false;
  }
};

const hasAllowedOrigin = (
  origin: string | undefined,
  port: number,
): boolean => {
  if (origin === undefined) return true;
  try {
    const parsed = new URL(origin);
    return (
      parsed.protocol === 'http:' &&
      parsed.port === String(port) &&
      localHostname(parsed.hostname)
    );
  } catch {
    return false;
  }
};

class ScanFailure extends Error {
  constructor() {
    super('Scan failed');
    this.name = 'ScanFailure';
  }
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const hasExactKeys = (
  value: Record<string, unknown>,
  allowed: readonly string[],
  minimum = allowed.length,
): boolean => {
  const keys = Object.keys(value);
  return (
    keys.length >= minimum &&
    keys.length <= allowed.length &&
    keys.every((key) => allowed.includes(key))
  );
};

const validSkillPatch = (
  value: unknown,
): value is UpdateSkillStateRequest => {
  if (
    !isObject(value) ||
    !hasExactKeys(value, ['favorite', 'tagIds', 'note'], 1)
  ) {
    return false;
  }
  return (
    (value.favorite === undefined || typeof value.favorite === 'boolean') &&
    (value.tagIds === undefined ||
      (Array.isArray(value.tagIds) &&
        value.tagIds.every((id) => typeof id === 'string') &&
        new Set(value.tagIds).size === value.tagIds.length)) &&
    (value.note === undefined || typeof value.note === 'string')
  );
};

const validTagNameBody = (
  value: unknown,
): value is { name: string } =>
  isObject(value) &&
  hasExactKeys(value, ['name']) &&
  typeof value.name === 'string' &&
  value.name.trim().length > 0;

const validTagOrderBody = (
  value: unknown,
): value is { orderedTagIds: string[] } =>
  isObject(value) &&
  hasExactKeys(value, ['orderedTagIds']) &&
  Array.isArray(value.orderedTagIds) &&
  value.orderedTagIds.every(
    (id) => typeof id === 'string' && id.trim().length > 0,
  );

const validInstallSkillBody = (
  value: unknown,
): value is { url: string } =>
  isObject(value) &&
  hasExactKeys(value, ['url']) &&
  typeof value.url === 'string' &&
  value.url.trim().length > 0;

const sendInvalidInput = (response: Response): void => {
  response.status(400).json(errorBody('INVALID_INPUT', '请求内容无效。'));
};

const sendClientUnavailable = (response: Response): void => {
  response
    .status(404)
    .json(errorBody('CLIENT_UNAVAILABLE', '客户端资源尚未构建。'));
};

const sendApiNotFound = (response: Response): void => {
  response
    .status(404)
    .json(errorBody('API_NOT_FOUND', '未找到请求的 API。'));
};

const unknownErrorCode = (error: unknown): unknown =>
  typeof error === 'object' && error !== null && 'code' in error
    ? error.code
    : undefined;

const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "connect-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
  "form-action 'none'",
].join('; ');

const rawPathFrom = (originalUrl: string): string => {
  const queryStart = originalUrl.indexOf('?');
  return queryStart === -1 ? originalUrl : originalUrl.slice(0, queryStart);
};

type PathClassification =
  | { kind: 'api' }
  | { kind: 'api-alias' }
  | { kind: 'invalid' }
  | { kind: 'static' };

const classifyPath = (originalUrl: string): PathClassification => {
  const rawPath = rawPathFrom(originalUrl);
  let decodedPath: string;
  try {
    decodedPath = decodeURIComponent(rawPath);
  } catch {
    return { kind: 'invalid' };
  }
  if (
    !rawPath.startsWith('/') ||
    rawPath.includes('//') ||
    decodedPath.includes('//') ||
    decodedPath.includes('\\') ||
    /[\u0000-\u001f\u007f]/.test(decodedPath)
  ) {
    return { kind: 'invalid' };
  }
  const decodedSegments = decodedPath.slice(1).split('/');
  if (decodedSegments.some((segment) => segment === '.' || segment === '..')) {
    return { kind: 'invalid' };
  }
  const firstSegment = decodedSegments[0] ?? '';
  if (firstSegment.toLowerCase() !== 'api') return { kind: 'static' };
  const canonical = rawPath === '/api' || rawPath.startsWith('/api/');
  return { kind: canonical ? 'api' : 'api-alias' };
};

const bootstrapJson = (token: string): string =>
  JSON.stringify({ token })
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');

const injectBootstrap = (html: string, token: string): string => {
  const data = `<script type="application/json" id="skill-manager-bootstrap">${bootstrapJson(token)}</script>`;
  return html.includes('</head>')
    ? html.replace('</head>', `${data}</head>`)
    : `${data}${html}`;
};

const mergeInventory = (
  snapshot: ScanSnapshot,
  userData: UserData,
): InventoryResponse => {
  const skills = snapshot.skills.map((skill) => {
    const state = userData.skills[skill.id];
    return state === undefined
      ? structuredClone(skill)
      : {
          ...structuredClone(skill),
          favorite: state.favorite,
          tagIds: [...state.tagIds],
          note: state.note,
        };
  });
  return {
    skills,
    tags: structuredClone(userData.tags),
    scan: { ...structuredClone(snapshot), skills: structuredClone(skills) },
    updatedAt: userData.updatedAt,
  };
};

export const createApp = (deps: AppDependencies): express.Express => {
  const app = express();
  app.disable('x-powered-by');
  app.disable('etag');
  app.set('case sensitive routing', true);
  const runScanner = deps.scan ?? scanRoots;
  const remoteAddress =
    deps.remoteAddress ?? ((request: Request) => request.socket.remoteAddress);
  let snapshot: ScanSnapshot | undefined;
  let scanInFlight: Promise<InventoryResponse> | undefined;

  app.use((request, response, next) => {
    const pathClassification = classifyPath(request.originalUrl);
    response.set({
      'Content-Security-Policy': CONTENT_SECURITY_POLICY,
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
    });
    if (pathClassification.kind !== 'static') {
      response.set('Cache-Control', 'no-store');
    }
    if (pathClassification.kind === 'invalid') {
      response
        .status(400)
        .json(errorBody('INVALID_PATH', '请求路径格式无效。'));
      return;
    }
    if (pathClassification.kind === 'api-alias') {
      sendApiNotFound(response);
      return;
    }
    next();
  });

  app.use((request, response, next) => {
    if (!isLoopbackAddress(remoteAddress(request))) {
      response
        .status(403)
        .json(errorBody('LOCAL_ONLY', '仅允许本机访问。'));
      return;
    }
    if (!hasLocalHostHeader(request.header('host'))) {
      response
        .status(403)
        .json(errorBody('INVALID_HOST', '仅允许通过本机地址访问。'));
      return;
    }
    if (
      !hasAllowedOrigin(
        request.header('origin'),
        deps.port ?? PRODUCTION_PORT,
      )
    ) {
      response
        .status(403)
        .json(errorBody('INVALID_ORIGIN', '请求来源不受支持。'));
      return;
    }
    next();
  });

  app.use('/api', (request, response, next) => {
    if (
      request.method !== 'GET' &&
      !tokenMatches(deps.token, request.header('x-skill-manager-token'))
    ) {
      response
        .status(403)
        .json(errorBody('FORBIDDEN', '缺少或无效的访问凭证。'));
      return;
    }
    next();
  });

  app.use(express.json({ limit: '64kb' }));

  const currentInventory = async (): Promise<InventoryResponse> => {
    if (snapshot === undefined) throw new ScanFailure();
    return mergeInventory(snapshot, await deps.store.load());
  };

  const readOnlyInventory = async (): Promise<InventoryResponse> => {
    let scanned: ScanSnapshot;
    try {
      scanned = await runScanner(deps.roots);
    } catch {
      throw new ScanFailure();
    }
    if (
      scanned.skills.length === 0 &&
      scanned.roots.length > 0 &&
      scanned.roots.every(({ healthy }) => !healthy)
    ) {
      throw new ScanFailure();
    }
    return mergeInventory(
      scanned,
      await deps.store.previewReconcileSeenSkills(scanned.skills),
    );
  };

  const inventory = async (forceScan = false): Promise<InventoryResponse> => {
    if (!forceScan && snapshot !== undefined) {
      return mergeInventory(snapshot, await deps.store.load());
    }
    if (scanInFlight !== undefined) return scanInFlight;
    scanInFlight = (async () => {
      let scanned: ScanSnapshot;
      try {
        scanned = await runScanner(deps.roots);
      } catch {
        throw new ScanFailure();
      }
      if (
        scanned.skills.length === 0 &&
        scanned.roots.length > 0 &&
        scanned.roots.every(({ healthy }) => !healthy)
      ) {
        throw new ScanFailure();
      }
      const userData = await deps.store.reconcileSeenSkills(scanned.skills);
      snapshot = scanned;
      return mergeInventory(scanned, userData);
    })();
    try {
      return await scanInFlight;
    } finally {
      scanInFlight = undefined;
    }
  };

  app.get('/api/health', (_request, response) => {
    response.json({ service: 'codex-skill-manager', status: 'ok' });
  });

  app.get('/api/inventory/read-only', async (_request, response, next) => {
    try {
      response.json(await readOnlyInventory());
    } catch (error) {
      next(error);
    }
  });

  app.get('/api/inventory', async (_request, response, next) => {
    try {
      response.json(await inventory());
    } catch (error) {
      next(error);
    }
  });

  app.get('/api/usage', async (_request, response) => {
    const now = deps.clock?.() ?? new Date();
    const unavailable: UsageResponse = {
      status: 'unavailable',
      windowStartedAt: new Date(now.getTime() - 90 * 24 * 60 * 60 * 1_000).toISOString(),
      windowEndedAt: now.toISOString(),
      skills: [],
      warnings: [],
      message: '使用数据暂不可用。',
    };
    if (deps.usage === undefined) {
      response.json(unavailable);
      return;
    }
    try {
      response.json(await deps.usage((await inventory()).skills));
    } catch {
      response.json(unavailable);
    }
  });

  app.post('/api/scan', async (request, response, next) => {
    if (!isObject(request.body) || Object.keys(request.body).length !== 0) {
      sendInvalidInput(response);
      return;
    }
    try {
      response.json({ inventory: await inventory(true) });
    } catch (error) {
      if (!(error instanceof ScanFailure)) {
        next(error);
        return;
      }
      try {
        response.status(503).json({
          ...errorBody(
            'SCAN_FAILED',
            snapshot === undefined
              ? '扫描失败，请检查技能目录配置。'
              : '扫描失败，已保留上一次成功结果。',
          ),
          ...(snapshot === undefined
            ? {}
            : { inventory: await currentInventory() }),
        });
      } catch (inventoryError) {
        next(inventoryError);
      }
    }
  });

  app.post('/api/skills/install', async (request, response, next) => {
    if (!validInstallSkillBody(request.body)) {
      sendInvalidInput(response);
      return;
    }
    if (deps.installSkill === undefined) {
      response
        .status(503)
        .json(errorBody('INSTALL_UNAVAILABLE', 'Skill 安装功能暂不可用。'));
      return;
    }
    try {
      const before = await inventory();
      const installed = await deps.installSkill({
        url: request.body.url.trim(),
        installedCanonicalNames: before.skills.map(
          ({ canonicalName }) => canonicalName,
        ),
      });
      const refreshed = await inventory(true);
      const skill = refreshed.skills.find(
        ({ canonicalName }) => canonicalName === installed.canonicalName,
      );
      if (skill === undefined) {
        response.status(500).json(
          errorBody(
            'INSTALL_NOT_DISCOVERED',
            'Skill 已写入，但重新扫描后未能识别。',
          ),
        );
        return;
      }
      response.status(201).json({ skill, inventory: refreshed });
    } catch (error) {
      next(error);
    }
  });

  app.patch(
    '/api/skills/:id',
    async (request: Request<{ id: string }>, response) => {
      if (!validSkillPatch(request.body)) {
        sendInvalidInput(response);
        return;
      }
      const currentInventory = await inventory();
      const discovered = currentInventory.skills.find(
        ({ id }) => id === request.params.id,
      );
      if (discovered === undefined) {
        response
          .status(404)
          .json(errorBody('SKILL_NOT_FOUND', '未找到指定的技能。'));
        return;
      }
      const userState = await deps.store.updateSkill(
        discovered.id,
        request.body,
      );
      const skill: SkillRecord = {
        ...discovered,
        favorite: userState.favorite,
        tagIds: [...userState.tagIds],
        note: userState.note,
      };
      response.json({ skill, userState });
    },
  );

  app.post('/api/tags', async (request, response) => {
    if (!validTagNameBody(request.body)) {
      sendInvalidInput(response);
      return;
    }
    const tag = await deps.store.createTag(request.body.name);
    response.status(201).json({ tag });
  });

  app.patch(
    '/api/tags/:id',
    async (request: Request<{ id: string }>, response) => {
      if (!validTagNameBody(request.body)) {
        sendInvalidInput(response);
        return;
      }
      const tag = await deps.store.renameTag(
        request.params.id,
        request.body.name,
      );
      response.json({ tag });
    },
  );

  app.put('/api/tags/order', async (request, response) => {
    if (!validTagOrderBody(request.body)) {
      sendInvalidInput(response);
      return;
    }
    const tags = await deps.store.reorderTags(request.body.orderedTagIds);
    response.json({ tags });
  });

  app.delete(
    '/api/tags/:id',
    async (request: Request<{ id: string }>, response) => {
      if (
        !isObject(request.body) ||
        !hasExactKeys(request.body, ['confirm']) ||
        request.body.confirm !== true
      ) {
        response
          .status(400)
          .json(
            errorBody(
              'CONFIRMATION_REQUIRED',
              '删除标签前需要明确确认。',
            ),
          );
        return;
      }
      const updatedSkillIds = await deps.store.deleteTag(
        request.params.id,
      );
      response.json({
        deletedTagId: request.params.id,
        updatedSkillIds,
      });
    },
  );

  app.use('/api', (_request, response) => {
    sendApiNotFound(response);
  });

  if (deps.staticClientPath !== undefined) {
    const staticRoot = path.resolve(deps.staticClientPath);
    app.get('/', async (_request, response, next) => {
      try {
        const html = await readFile(path.join(staticRoot, 'index.html'), 'utf8');
        response
          .set('Cache-Control', 'no-store')
          .type('html')
          .send(injectBootstrap(html, deps.token));
      } catch (error) {
        if (unknownErrorCode(error) === 'ENOENT') {
          sendClientUnavailable(response);
          return;
        }
        next(error);
      }
    });
    app.use(
      express.static(staticRoot, {
        dotfiles: 'deny',
        fallthrough: true,
        index: false,
      }),
    );
  }

  app.get('/', (_request, response) => {
    sendClientUnavailable(response);
  });

  app.use((error: unknown, _request: Request, response: Response, _next: NextFunction) => {
    const errorType =
      typeof error === 'object' && error !== null && 'type' in error
        ? error.type
        : undefined;
    if (errorType === 'entity.parse.failed') {
      response
        .status(400)
        .json(errorBody('INVALID_JSON', 'JSON 请求内容格式错误。'));
      return;
    }
    if (errorType === 'entity.too.large') {
      response
        .status(413)
        .json(errorBody('BODY_TOO_LARGE', '请求内容过大。'));
      return;
    }
    if (error instanceof ScanFailure) {
      response
        .status(503)
        .json(errorBody('SCAN_FAILED', '扫描失败，请检查技能目录配置。'));
      return;
    }
    if (error instanceof StoreError) {
      if (error.code === 'NOT_FOUND') {
        response
          .status(404)
          .json(errorBody('TAG_NOT_FOUND', '未找到指定的标签。'));
        return;
      }
      if (error.code === 'VALIDATION_ERROR') {
        sendInvalidInput(response);
        return;
      }
      response
        .status(500)
        .json(
          errorBody('STORE_ERROR', '用户数据暂时无法读取或保存。'),
        );
      return;
    }
    if (error instanceof SkillInstallError) {
      const status =
        error.code === 'INVALID_GITHUB_URL'
          ? 400
          : error.code === 'SKILL_ALREADY_INSTALLED'
            ? 409
            : error.code === 'SKILL_NOT_FOUND' ||
                error.code === 'MULTIPLE_SKILLS_FOUND' ||
                error.code === 'INVALID_SKILL' ||
                error.code === 'UNSAFE_SKILL'
              ? 422
              : error.code === 'DOWNLOAD_FAILED' ||
                  error.code === 'LOCALIZATION_FAILED'
                ? 502
                : 500;
      response.status(status).json(errorBody(error.code, error.message));
      return;
    }
    const errorCode = unknownErrorCode(error);
    if (errorCode === 'ENOENT') {
      response.status(404).json(errorBody('NOT_FOUND', '未找到请求的资源。'));
      return;
    }
    response.status(500).json(errorBody('INTERNAL_ERROR', '服务暂时不可用。'));
  });

  return app;
};

import type {
  InventoryResponse,
  MutationErrorResponse,
  RescanResponse,
} from '../shared/types.js';

export interface SkillManagerApi {
  getInventory(): Promise<InventoryResponse>;
  rescan(): Promise<InventoryResponse>;
}

export class ApiError extends Error {
  readonly code: string;
  readonly status: number;
  readonly retainedInventory: InventoryResponse | undefined;

  constructor(
    code: string,
    message: string,
    status: number,
    retainedInventory?: InventoryResponse,
  ) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
    this.retainedInventory = retainedInventory;
  }
}

const readToken = (documentRoot: Document): string => {
  const raw = documentRoot.querySelector('#skill-manager-bootstrap')?.textContent;
  try {
    const value: unknown = JSON.parse(raw ?? '');
    if (
      typeof value === 'object' &&
      value !== null &&
      'token' in value &&
      typeof value.token === 'string' &&
      value.token.length > 0
    ) {
      return value.token;
    }
  } catch {
    // The stable error below keeps malformed bootstrap details out of the UI.
  }
  throw new ApiError(
    'BOOTSTRAP_INVALID',
    '客户端初始化失败，请重新启动技能管理器。',
    0,
  );
};

const parseResponse = async <T>(response: Response): Promise<T> => {
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new ApiError('INVALID_RESPONSE', '服务返回了无效响应。', response.status);
  }
  if (response.ok) return body as T;

  const error = body as Partial<MutationErrorResponse> & {
    inventory?: InventoryResponse;
  };
  const code = error.error?.code ?? 'REQUEST_FAILED';
  const message = error.error?.message ?? '请求失败，请稍后重试。';
  throw new ApiError(code, message, response.status, error.inventory);
};

export const createBrowserApi = (
  documentRoot: Document = document,
): SkillManagerApi => {
  const token = readToken(documentRoot);
  return {
    async getInventory() {
      const response = await fetch('/api/inventory', {
        headers: { Accept: 'application/json' },
      });
      return parseResponse<InventoryResponse>(response);
    },
    async rescan() {
      const response = await fetch('/api/scan', {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          'x-skill-manager-token': token,
        },
        body: '{}',
      });
      return (await parseResponse<RescanResponse>(response)).inventory;
    },
  };
};

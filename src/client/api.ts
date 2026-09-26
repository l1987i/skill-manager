import type {
  CreateTagResponse,
  DeleteTagRequest,
  DeleteTagResponse,
  InstallSkillResponse,
  InventoryResponse,
  MutationErrorResponse,
  ReorderTagsResponse,
  RescanResponse,
  UpdateTagResponse,
  UpdateSkillStateRequest,
  UpdateSkillStateResponse,
  UsageResponse,
} from '../shared/types.js';

export interface SkillManagerApi {
  getInventory(): Promise<InventoryResponse>;
  getUsage(): Promise<UsageResponse>;
  rescan(): Promise<InventoryResponse>;
  installSkill(url: string): Promise<InstallSkillResponse>;
  updateSkill(
    id: string,
    patch: UpdateSkillStateRequest,
  ): Promise<UpdateSkillStateResponse>;
  createTag(name: string): Promise<CreateTagResponse>;
  renameTag(id: string, name: string): Promise<UpdateTagResponse>;
  reorderTags(orderedTagIds: string[]): Promise<ReorderTagsResponse>;
  deleteTag(
    id: string,
    request: DeleteTagRequest,
  ): Promise<DeleteTagResponse>;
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
  const mutate = async <T>(
    path: string,
    method: 'POST' | 'PATCH' | 'PUT' | 'DELETE',
    body: unknown,
  ): Promise<T> => {
    const response = await fetch(path, {
      method,
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'x-skill-manager-token': token,
      },
      body: JSON.stringify(body),
    });
    return parseResponse<T>(response);
  };
  return {
    async getInventory() {
      const response = await fetch('/api/inventory', {
        headers: { Accept: 'application/json' },
      });
      return parseResponse<InventoryResponse>(response);
    },
    async getUsage() {
      const response = await fetch('/api/usage', {
        headers: { Accept: 'application/json' },
      });
      return parseResponse<UsageResponse>(response);
    },
    async rescan() {
      return (await mutate<RescanResponse>('/api/scan', 'POST', {})).inventory;
    },
    async installSkill(url) {
      return mutate<InstallSkillResponse>('/api/skills/install', 'POST', {
        url,
      });
    },
    async updateSkill(id, patch) {
      return mutate<UpdateSkillStateResponse>(
        `/api/skills/${encodeURIComponent(id)}`,
        'PATCH',
        patch,
      );
    },
    async createTag(name) {
      return mutate<CreateTagResponse>('/api/tags', 'POST', { name });
    },
    async renameTag(id, name) {
      return mutate<UpdateTagResponse>(
        `/api/tags/${encodeURIComponent(id)}`,
        'PATCH',
        { name },
      );
    },
    async reorderTags(orderedTagIds) {
      return mutate<ReorderTagsResponse>('/api/tags/order', 'PUT', {
        orderedTagIds,
      });
    },
    async deleteTag(id, request) {
      return mutate<DeleteTagResponse>(
        `/api/tags/${encodeURIComponent(id)}`,
        'DELETE',
        request,
      );
    },
  };
};

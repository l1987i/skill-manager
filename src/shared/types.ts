export type SourceKind =
  | 'codex'
  | 'agents'
  | 'cc-switch'
  | 'plugin'
  | 'custom';

export type IsoTimestamp = string;

export interface PluginMetadata {
  name: string;
  version: string | null;
  marketplace: string | null;
}

export type SourceMetadataValue = string | number | boolean | null;

export interface SkillSource {
  kind: SourceKind;
  root: string;
  path: string;
  healthy: boolean;
  warnings: string[];
  version?: string | null;
  plugin?: PluginMetadata | null;
  modifiedAt?: IsoTimestamp | null;
  metadata?: Record<string, SourceMetadataValue>;
}

export interface SkillPrompt {
  text: string;
  generated: boolean;
}

export interface SkillRecord {
  id: string;
  canonicalName: string;
  title: string;
  description: string;
  prompt: SkillPrompt;
  sources: SkillSource[];
  favorite: boolean;
  categoryId: string | null;
  note: string;
  warnings: string[];
}

export interface Category {
  id: string;
  name: string;
  createdAt: IsoTimestamp;
  updatedAt: IsoTimestamp;
}

export interface UserSkillState {
  skillId: string;
  favorite: boolean;
  categoryId: string | null;
  note: string;
  updatedAt: IsoTimestamp;
  firstSeenAt: IsoTimestamp;
  lastSeenAt: IsoTimestamp;
  missingSince: IsoTimestamp | null;
}

export interface UserData {
  version: number;
  categories: Category[];
  skills: Record<string, UserSkillState>;
  updatedAt: IsoTimestamp;
}

export interface ScanRootResult {
  kind: SourceKind;
  root: string;
  healthy: boolean;
  warnings: string[];
  skillIds: string[];
  scannedAt: IsoTimestamp;
}

export interface ScanSnapshot {
  scannedAt: IsoTimestamp;
  roots: ScanRootResult[];
  skills: SkillRecord[];
  warnings: string[];
}

export interface InventoryResponse {
  skills: SkillRecord[];
  categories: Category[];
  scan: ScanSnapshot;
  updatedAt: IsoTimestamp;
}

export interface UpdateSkillStateRequest {
  favorite?: boolean;
  categoryId?: string | null;
  note?: string;
}

export interface UpdateSkillStateResponse {
  skill: SkillRecord;
  userState: UserSkillState;
}

export interface CreateCategoryRequest {
  name: string;
}

export interface CreateCategoryResponse {
  category: Category;
}

export interface UpdateCategoryRequest {
  name: string;
}

export interface UpdateCategoryResponse {
  category: Category;
}

export interface ReorderCategoriesRequest {
  orderedCategoryIds: string[];
}

export interface ReorderCategoriesResponse {
  categories: Category[];
}

export interface DeleteCategoryRequest {
  replacementCategoryId: string | null;
}

export interface DeleteCategoryResponse {
  deletedCategoryId: string;
  updatedSkillIds: string[];
}

export interface RescanRequest {
  roots?: string[];
}

export interface RescanResponse {
  inventory: InventoryResponse;
}

export interface MutationErrorResponse {
  error: {
    code: string;
    message: string;
    details?: Record<string, SourceMetadataValue>;
  };
}

export type SourceKind =
  | 'codex'
  | 'agents'
  | 'cc-switch'
  | 'plugin'
  | 'workbuddy'
  | 'claude'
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
  tagIds: string[];
  note: string;
  warnings: string[];
}

export interface Tag {
  id: string;
  name: string;
  ruleKey: string | null;
  createdAt: IsoTimestamp;
  updatedAt: IsoTimestamp;
}

export interface UserSkillState {
  skillId: string;
  favorite: boolean;
  tagIds: string[];
  tagsInitialized: boolean;
  note: string;
  updatedAt: IsoTimestamp;
  firstSeenAt: IsoTimestamp;
  lastSeenAt: IsoTimestamp;
  missingSince: IsoTimestamp | null;
}

export interface UserData {
  version: 2;
  tags: Tag[];
  disabledRuleKeys: string[];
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
  tags: Tag[];
  scan: ScanSnapshot;
  updatedAt: IsoTimestamp;
}

export interface SkillUsageRecord {
  skillId: string;
  count: number;
  lastUsedAt: IsoTimestamp | null;
}

export interface UsageReadyResponse {
  status: 'ready';
  windowStartedAt: IsoTimestamp;
  windowEndedAt: IsoTimestamp;
  skills: SkillUsageRecord[];
  warnings: string[];
}

export interface UsageUnavailableResponse {
  status: 'unavailable';
  windowStartedAt: IsoTimestamp;
  windowEndedAt: IsoTimestamp;
  skills: [];
  warnings: string[];
  message: string;
}

export type UsageResponse = UsageReadyResponse | UsageUnavailableResponse;

export interface UpdateSkillStateRequest {
  favorite?: boolean;
  tagIds?: string[];
  note?: string;
}

export interface UpdateSkillStateResponse {
  skill: SkillRecord;
  userState: UserSkillState;
}

export interface CreateTagRequest {
  name: string;
}

export interface CreateTagResponse {
  tag: Tag;
}

export interface UpdateTagRequest {
  name: string;
}

export interface UpdateTagResponse {
  tag: Tag;
}

export interface ReorderTagsRequest {
  orderedTagIds: string[];
}

export interface ReorderTagsResponse {
  tags: Tag[];
}

export interface DeleteTagRequest {
  confirm: boolean;
}

export interface DeleteTagResponse {
  deletedTagId: string;
  updatedSkillIds: string[];
}

export type RescanRequest = Record<string, never>;

export interface RescanResponse {
  inventory: InventoryResponse;
}

export interface InstallSkillRequest {
  url: string;
}

export interface InstallSkillResponse {
  skill: SkillRecord;
  inventory: InventoryResponse;
}

export interface MutationErrorResponse {
  error: {
    code: string;
    message: string;
    details?: Record<string, SourceMetadataValue>;
  };
}

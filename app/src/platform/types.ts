export type DocSource =
  | { kind: 'sample'; sampleId: string }
  | { kind: 'file'; fileName: string; path?: string };

export interface OpenedDocument {
  /** Stable id for the lifetime of the app session; sample ids are stable across runs. */
  docId: string;
  title: string;
  bytes: ArrayBuffer;
  source: DocSource;
}

export interface RecentDocument {
  docId: string;
  title: string;
  lastPage: number;
  openedAt: number;
  source: DocSource;
  thumbnail?: string;
}

export interface SampleDescriptor {
  id: string;
  title: string;
  fileName: string;
}

export interface StoredValue<T> {
  version: number;
  data: T;
}

export interface StorageAdapter {
  get<T>(key: string): Promise<StoredValue<T> | undefined>;
  set<T>(key: string, value: StoredValue<T>): Promise<void>;
  remove(key: string): Promise<void>;
}

export interface SecretsAdapter {
  setKey(profileId: string, apiKey: string): Promise<void>;
  /** Returns a masked hint (e.g. "••••abcd") if a key is stored, otherwise null. */
  hint(profileId: string): Promise<string | null>;
  clear(profileId: string): Promise<void>;
}

export interface WindowControls {
  minimize(): void;
  toggleMaximize(): void;
  close(): void;
}

export type UiLanguage = 'zh-CN' | 'en';
export type TargetLanguage = 'zh-CN' | 'en';
export type ContextMode = 'paragraph' | 'selection';
/**
 * Translation-only models (Hunyuan-MT, Qwen-MT, NLLB, …) translate every
 * source-like passage in the request instead of following instructions, so a
 * paragraph sent as context is translated and returned with the result.
 */
export type ModelKind = 'general' | 'translation';
export type ProviderProtocol =
  | 'openai-chat'
  | 'openai-responses'
  | 'anthropic-messages';

export interface AiProfile {
  id: string;
  name: string;
  presetId: string;
  protocol: ProviderProtocol;
  baseUrl: string;
  model: string;
  /** How the model treats context; suggested from the model id, user-editable. */
  modelKind: ModelKind;
  customInstructions: string;
  createdAt: number;
  updatedAt: number;
}

export interface ChatMessage {
  role: 'system' | 'user';
  content: string;
}

export interface AiStreamRequest {
  profile: AiProfile;
  messages: ChatMessage[];
  targetLanguage: TargetLanguage;
  signal: AbortSignal;
}

export interface ConnectionTestResult {
  latencyMs: number;
  model: string;
}

export type AiErrorKind =
  | 'not-configured'
  | 'auth'
  | 'model'
  | 'rate-limit'
  | 'provider'
  | 'connection'
  | 'timeout'
  | 'too-long'
  | 'protocol'
  | 'empty'
  | 'cancelled';

export class AiError extends Error {
  readonly kind: AiErrorKind;
  readonly status?: number;
  readonly detail?: string;

  constructor(kind: AiErrorKind, message: string, options?: { status?: number; detail?: string }) {
    super(message);
    this.name = 'AiError';
    this.kind = kind;
    this.status = options?.status;
    this.detail = options?.detail;
  }
}

export interface AiClient {
  /** Streams translated text deltas. Must honor the abort signal. */
  streamText(request: AiStreamRequest): AsyncGenerator<string, void, undefined>;
  listModels(profile: AiProfile): Promise<string[]>;
  testConnection(profile: AiProfile): Promise<ConnectionTestResult>;
}

export type DemoState =
  | 'normal'
  | 'slow'
  | 'auth-error'
  | 'rate-limit'
  | 'network-error'
  | 'empty-response';

export interface DemoControls {
  readonly available: boolean;
  getState(): DemoState;
  setState(state: DemoState): void;
}

export interface Platform {
  readonly kind: 'browser' | 'electron';
  readonly samples: SampleDescriptor[];
  openDocumentDialog(): Promise<OpenedDocument | null>;
  openDroppedFile(file: File): Promise<OpenedDocument>;
  openSample(sampleId: string): Promise<OpenedDocument>;
  reopenRecent(recent: RecentDocument): Promise<OpenedDocument | null>;
  storage: StorageAdapter;
  secrets: SecretsAdapter;
  window: WindowControls;
  ai: AiClient;
  demo: DemoControls;
}

export interface OpenedDocumentPayload {
  docId: string;
  title: string;
  bytes: Uint8Array;
  fileName: string;
  path?: string;
}

export interface StreamStartPayload {
  requestId: string;
  url: string;
  headers: Record<string, string>;
  body: string;
  profileId: string;
  allowEmptyKey?: boolean;
}

export type StreamEvent =
  | { requestId: string; type: 'chunk'; chunk: Uint8Array }
  | { requestId: string; type: 'done' }
  | { requestId: string; type: 'error'; status?: number; body?: string };

export interface ModelListPayload {
  url: string;
  headers: Record<string, string>;
  profileId: string;
  allowEmptyKey?: boolean;
}

export interface ModelListResult {
  ok: boolean;
  status: number;
  body: string;
}

export interface ConnectionTestPayload {
  url: string;
  headers: Record<string, string>;
  body: string;
  profileId: string;
  allowEmptyKey?: boolean;
}

export interface ConnectionTestResultPayload {
  ok: boolean;
  status?: number;
  body?: string;
  latencyMs?: number;
}

export interface ElectronBridge {
  openDocument(): Promise<OpenedDocumentPayload | null>;
  reopenFile(recent: RecentDocument): Promise<OpenedDocumentPayload | null>;
  storageGet(key: string): Promise<StoredValue<unknown> | undefined>;
  storageSet(key: string, value: StoredValue<unknown>): Promise<void>;
  storageRemove(key: string): Promise<void>;
  secretsSet(profileId: string, apiKey: string): Promise<void>;
  secretsHint(profileId: string): Promise<string | null>;
  secretsClear(profileId: string): Promise<void>;
  /** Fire-and-forget: resolves once the host has accepted the request, not when the stream ends. */
  streamStart(payload: StreamStartPayload): Promise<void>;
  streamCancel(requestId: string): Promise<void>;
  onStreamEvent(callback: (event: StreamEvent) => void): void;
  listModels(payload: ModelListPayload): Promise<ModelListResult>;
  testConnection(payload: ConnectionTestPayload): Promise<ConnectionTestResultPayload>;
  windowMinimize(): void;
  windowToggleMaximize(): void;
  windowClose(): void;
}

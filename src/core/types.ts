/**
 * Canonical types for the WhizAI CLI execution model.
 *
 * Every CLI command compiles to a RunSpec and submits it through a single
 * execution path. No command is allowed to bypass this shape.
 */

// ─── Asset ────────────────────────────────────────────────────────────────────

/**
 * All forms of asset references the CLI accepts. The AssetResolver converts
 * all of these into a CanonicalAssetRef before the spec is submitted.
 */
export type AssetInput =
  | { type: 'local'; path: string }
  | { type: 'url'; url: string }
  | { type: 'asset_id'; id: string }
  | { type: 'artifact_id'; id: string }
  | { type: 'base64'; data: string; mimeType: string };

export interface CanonicalAssetRef {
  /** Resolved URL after any local upload or artifact resolution. */
  url: string;
  /** Original input form, for audit/replay. */
  originalInput: AssetInput;
  /** MIME type when known. */
  mimeType?: string;
  /** SHA-256 hash of the content, if computed locally. */
  contentHash?: string;
}

// ─── RunSpec ──────────────────────────────────────────────────────────────────

/**
 * Normalized run spec — the single shape all CLI interfaces compile to.
 * This mirrors the platform execution model, not the CLI command syntax.
 */
export interface RunSpec {
  /**
   * Capability slug (`image.edit`, `video.generate`) or raw workflow slug
   * (`image-edit-v1`) for advanced usage. The platform resolves this to a
   * workflow run.
   */
  target: string;

  /**
   * Resolved input payload. All asset refs are canonical URLs by this point.
   */
  inputs: Record<string, unknown>;

  /**
   * Execution behavior controls.
   */
  execution: {
    /** Prefer async execution; do not wait for the result inline. */
    async?: boolean;
    /** After submitting, poll and stream progress to stdout. */
    watch?: boolean;
    /** Validate and print the spec without submitting. */
    dryRun?: boolean;
    /** Idempotency key — reuse a previous run if the key matches. */
    idempotencyKey?: string;
  };

  /**
   * Provider/model routing overrides. These are advanced options; the
   * platform workflow policy defines sensible defaults.
   */
  routing?: {
    provider?: string;
    model?: string;
  };

  /**
   * Output handling preferences.
   */
  output?: {
    /** Print full JSON result to stdout instead of human-readable display. */
    json?: boolean;
    /** Directory or file path to write downloaded artifacts. */
    path?: string;
    /** Automatically download artifacts when the run completes. */
    download?: boolean;
  };

  /**
   * Webhook URL to call when the run completes (automation/CI use).
   */
  webhookUrl?: string;

  /**
   * Passthrough metadata recorded with the run for traceability.
   */
  metadata?: Record<string, string>;
}

// ─── Run lifecycle ────────────────────────────────────────────────────────────

export type RunStatus =
  | 'pending'
  | 'running'
  | 'succeeded'
  | 'failed'
  | 'cancelled';

/**
 * Derived read model for a run's result — what the platform says the run
 * actually produced, as opposed to which files it happened to write.
 *
 * `semanticType` is an open string on purpose: an unrecognised value must
 * degrade to a generic rendering, never break the CLI. Known values are text,
 * markdown, object, collection, image, video, audio, file, unknown.
 */
export interface PresentedOutput {
  key: string;
  label: string;
  semanticType: string;
  value?: unknown;
  truncated?: boolean;
  href?: string;
  mimeType?: string;
  sizeBytes?: number;
  artifactId?: string;
  itemType?: string;
  itemCount?: number;
  items?: PresentedOutput[];
  schema?: Record<string, unknown>;
}

export interface PresentedInput {
  key: string;
  label: string;
  semanticType?: string;
  value?: unknown;
  href?: string;
  mimeType?: string;
}

export interface PresentedAction {
  id: string;
  label: string;
  outputKey?: string;
  primary?: boolean;
  capabilitySlug?: string;
}

export interface RunPresentation {
  contractVersion: 1;
  /** `declared` | `inferred` (compatibility path) | `none`. */
  source: 'declared' | 'inferred' | 'none';
  /**
   * The run's customer-facing name, from the capability's `name`. Absent for a
   * workflow-only run — fall back to `workflowSlug` rather than formatting it.
   */
  title?: string;
  primary: PresentedOutput | null;
  secondary: PresentedOutput[];
  debug: PresentedOutput[];
  inputs: PresentedInput[];
  actions: PresentedAction[];
}

export interface Run {
  id: string;
  /** Underlying workflow run ID for debugging. */
  workflowRunId?: string;
  capabilityId?: string;
  capabilitySlug?: string;
  status: RunStatus;
  input: Record<string, unknown>;
  output?: Record<string, unknown>;
  artifacts?: Artifact[];
  error?: { message: string; code: string };
  createdAt: string;
  startedAt?: string;
  completedAt?: string;
  /** Derived result read model. Absent when the platform has it disabled. */
  presentation?: RunPresentation;
}

export interface RunStep {
  id: string;
  name: string;
  status: RunStatus;
  startedAt?: string;
  completedAt?: string;
  error?: string;
}

// ─── Artifact ─────────────────────────────────────────────────────────────────

export interface Artifact {
  id: string;
  type: string;
  name?: string;
  url?: string;
  runId?: string;
  stepId?: string;
  labels?: Record<string, string>;
  metadata?: Record<string, unknown>;
  createdAt: string;
}

// ─── Capability ───────────────────────────────────────────────────────────────

export interface CapabilityInputField {
  name: string;
  type: string;
  label?: string;
  description?: string;
  required?: boolean;
  default?: unknown;
  enum?: unknown[];
  /** JSON Schema for complex types. */
  schema?: Record<string, unknown>;
}

export interface Capability {
  id: string;
  slug: string;
  name: string;
  description?: string;
  category?: string;
  tags?: string[];
  status: 'draft' | 'published' | 'deprecated';
  version: string;
  inputContract?: CapabilityInputField[];
  inputSchema?: Record<string, unknown>;
  outputSchema?: Record<string, unknown>;
  workflows?: {
    primary?: {
      workflowId: string;
      workflowSlug?: string;
      workflowVersion?: string;
    };
  };
}

// ─── API response envelopes ───────────────────────────────────────────────────

export interface ListCapabilitiesResponse {
  capabilities: Capability[];
  total?: number;
  nextCursor?: string;
}

export interface ExecuteCapabilityResponse {
  run: Run;
}

export interface ListArtifactsResponse {
  artifacts: Artifact[];
  total?: number;
}

// ─── CLI config ───────────────────────────────────────────────────────────────

export interface CliConfig {
  apiKey?: string;
  baseUrl: string;
  defaultOutput?: 'human' | 'json';
}

// ─── Polling options ──────────────────────────────────────────────────────────

export interface PollOptions {
  /** Polling interval in ms. Default: 2000 */
  intervalMs?: number;
  /** Timeout in ms. Default: 600_000 (10 min) */
  timeoutMs?: number;
  onUpdate?: (run: Run) => void;
}

// ─── Video route table (GET /v1/model-router/video-routes) ──────────────────
// Mirrors VideoRouteTable in @whizurai/types 1.5.0.

export type VideoRouteTier = 'standard' | 'directed';

export interface VideoRouteTableEntry {
  model: string;
  routeTier: VideoRouteTier;
  lifecycle: 'candidate' | 'validated' | 'production';
  /** automatic: the router may pick it unnamed; explicit: only when named. */
  reach: 'automatic' | 'explicit';
}

export interface VideoRouteTable {
  version: 1;
  tierOrder: VideoRouteTier[];
  tiers: Record<VideoRouteTier, { defaultModel: string | null; automaticModels: string[] }>;
  models: VideoRouteTableEntry[];
}

// ─── Model catalogue (GET /v1/model-router/catalog) ─────────────────────────
// Mirrors ModelCatalog in @whizurai/types 1.16.0.

export const CATALOG_OPERATIONS = ['image_generate', 'image_edit', 'text'] as const;

export type CatalogOperation = (typeof CATALOG_OPERATIONS)[number];

export interface CatalogPrice {
  unit: 'image' | 'mtok_in' | 'none';
  usd: number;
  /** Day the price was read (YYYY-MM-DD). */
  pricedAt: string;
  source: string;
  note?: string;
}

export interface CatalogModel {
  /** What a run passes as `model`. */
  id: string;
  label: string;
  provider: 'openai' | 'kieai' | 'fleet';
  lifecycle: 'validated' | 'candidate';
  /** automatic: may be the default; explicit: runs only when named. */
  reach: 'automatic' | 'explicit';
  quality: 'draft' | 'standard' | 'premium';
  price: CatalogPrice;
  limits?: { maxReferenceImages?: number };
  notes?: string;
}

export interface CatalogOperationView {
  operation: CatalogOperation;
  default: string;
  models: CatalogModel[];
}

export interface ModelCatalog {
  version: string;
  operations: CatalogOperationView[];
}

// ─── Provider catalogue (GET /v1/model-router/provider-catalog) ─────────────
// Mirrors ProviderCatalog in @whizurai/types 1.33.0.

export const PROVIDER_CATALOG_USE_CASES = [
  'talking-picture',
  'image-to-video',
  'text-to-video',
  'text-to-image',
  'image-edit',
] as const;
export const PROVIDER_CATALOG_HOSTS = ['kieai', 'wivy'] as const;
export const PROVIDER_CATALOG_STATUSES = ['candidate', 'validated', 'unlisted', 'retired'] as const;

export type ProviderCatalogUseCase = (typeof PROVIDER_CATALOG_USE_CASES)[number];
export type ProviderCatalogHost = (typeof PROVIDER_CATALOG_HOSTS)[number];
/** candidate: runs only when named; validated: may be routed to; unlisted / retired: not runnable. */
export type ProviderCatalogStatus = (typeof PROVIDER_CATALOG_STATUSES)[number];

export interface ProviderCatalogQuery {
  useCase?: ProviderCatalogUseCase;
  host?: ProviderCatalogHost;
  status?: ProviderCatalogStatus;
}

export interface ProviderCatalogPrice {
  usd: number;
  /** What `usd` is charged per. */
  unit: 'second' | 'image' | 'video' | 'request' | 'other';
  resolution?: string;
  durationSec?: number;
  label: string;
}

export interface ProviderCatalogMode {
  mode: string;
  useCases: ProviderCatalogUseCase[];
  /** Role (image, audio, prompt, …) to the provider's input field. */
  fields: Record<string, string>;
  prices: ProviderCatalogPrice[];
}

export interface ProviderCatalogModel {
  /** `host/model`, also accepted as `model`. */
  id: string;
  host: ProviderCatalogHost;
  model: string;
  title?: string;
  modality?: 'video' | 'image' | 'audio' | '3d' | 'other';
  status: ProviderCatalogStatus;
  canonical?: string;
  useCases: ProviderCatalogUseCase[];
  modes: ProviderCatalogMode[];
  sourceUrl?: string;
  syncedAt?: string;
}

export interface ProviderCatalog {
  version: 1;
  useCases: ProviderCatalogUseCase[];
  useCase?: ProviderCatalogUseCase;
  models: ProviderCatalogModel[];
}

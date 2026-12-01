/**
 * The contract between the task manager and an agent provider. A provider knows how to discover its models, how to
 * start one delegated run as a detached process that writes its event stream to a file, and how to read that stream.
 * The task manager owns everything else: validation, worktrees, persistence, timeouts, verification.
 *
 * Only the Antigravity CLI implements it today; the boundary is here so another executor can be added as one more
 * implementation without touching the tools or the task manager.
 */

/**
 * The model tiers an orchestrator chooses from, lightest first: `hydrogen` for fast, routine, low-latency work,
 * `neon` (the default) for everyday complex work and standard coding, `carbon` for the hardest problems.
 */
export const MODEL_ALIASES = ["hydrogen", "neon", "carbon"] as const;
export type ModelAlias = (typeof MODEL_ALIASES)[number];
export const DEFAULT_MODEL_ALIAS: ModelAlias = "neon";

/**
 * Aliases earlier versions accepted, with the alias that took over their role. Old task records may still name them;
 * they are never resolved again, and the successor is only suggested in errors, never substituted.
 */
export const RETIRED_MODEL_ALIASES: Readonly<Record<string, ModelAlias>> = { argon: "carbon" };

export function isModelAlias(value: string): value is ModelAlias {
  return (MODEL_ALIASES as readonly string[]).includes(value);
}

export const EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
export type Effort = (typeof EFFORTS)[number];

export type ExecutionMode = "read_only" | "modify";

export interface ModelVariant {
  /** The identifier the provider's CLI accepts, e.g. "gemini-4-neon-high". */
  readonly modelId: string;
  /** The provider's display name, e.g. "Gemini 4 Neon (High)". */
  readonly label: string;
  readonly effort: Effort;
}

export interface AliasResolution {
  readonly alias: ModelAlias;
  /** Who makes the models behind the alias, e.g. "Gemini" (known even when the alias is unavailable). */
  readonly vendor: string;
  readonly available: boolean;
  /** Display name of the model family the alias resolved to, e.g. "Gemini 4 Neon" or "Gemini 4 Carbon". */
  readonly family: string | undefined;
  readonly variants: readonly ModelVariant[];
  /** Effort levels confirmed by the provider for this family (may be narrower than the variants list). */
  readonly efforts: readonly Effort[];
  /** Why the alias is unavailable, or a note about how efforts were determined. */
  readonly note: string | undefined;
}

export interface ProviderDescription {
  readonly provider: string;
  readonly displayName: string;
  readonly cliVersion: string | undefined;
  readonly aliases: Readonly<Record<ModelAlias, AliasResolution>>;
  /** Models the account has that Relay Bridge deliberately does not use (count and names, for transparency). */
  readonly otherModels: readonly string[];
  readonly checkedAt: string;
}

export interface ResolvedModel {
  readonly alias: ModelAlias;
  readonly modelId: string;
  readonly label: string;
  readonly effort: Effort;
  /** Set when the requested alias was missing from the account and another available alias was chosen instead. */
  readonly fallbackFrom?: { readonly alias: ModelAlias; readonly effort: Effort; readonly reason: string } | undefined;
}

/** Normalised events of a run's stream. */
export type ProviderEvent =
  | { readonly kind: "init"; readonly conversationId: string | undefined; readonly model: string | undefined }
  | {
      readonly kind: "step";
      readonly index: number;
      readonly done: boolean;
      readonly stepType: string;
      readonly toolName: string | undefined;
      readonly toolSummary: string | undefined;
      readonly toolError: string | undefined;
      readonly textDelta: string | undefined;
      readonly permissionDenied: string | undefined;
      /** What this model step used; the steps of one run add up to the run's usage. */
      readonly usage?: TokenUsage | undefined;
    }
  | {
      readonly kind: "result";
      readonly conversationId: string | undefined;
      readonly status: string;
      readonly response: string;
      readonly error: string | undefined;
      readonly finishedReason: string | undefined;
      readonly structuredOutput: unknown;
      readonly usage: TokenUsage | undefined;
      readonly durationSeconds: number | undefined;
    };

export interface TokenUsage {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly thinkingTokens: number;
  /** Input read from the provider's prompt cache, on top of `inputTokens` (absent in records before 0.3). */
  readonly cacheReadTokens?: number | undefined;
  readonly totalTokens: number;
}

/** One limit of a quota pool, e.g. the weekly limit. */
export interface QuotaWindow {
  /** The provider's name for the window, e.g. "weekly" or "5h". */
  readonly window: string;
  /** 0 (exhausted) to 1 (untouched); undefined when the provider does not say. */
  readonly remainingFraction: number | undefined;
  readonly resetsAt: string | undefined;
  /** The window does not apply right now (e.g. the five-hour limit while the weekly one is exhausted). */
  readonly disabled: boolean;
}

/** Models that share one quota, e.g. all Gemini models of an Antigravity account. */
export interface QuotaPool {
  readonly name: string;
  /** The aliases whose models draw on this pool. */
  readonly aliases: readonly ModelAlias[];
  readonly windows: readonly QuotaWindow[];
}

export interface QuotaSnapshot {
  readonly takenAt: string;
  readonly pools: readonly QuotaPool[];
}

/** Everything a provider needs to start one run. Paths are absolute. */
export interface RunSpec {
  readonly taskId: string;
  /** The directory the agent runs in (a worktree, the repository itself, or an empty scratch directory). */
  readonly workspace: string;
  readonly brief: string;
  readonly reportSchemaPath: string;
  readonly model: ResolvedModel;
  readonly mode: ExecutionMode;
  readonly policy: AgentPolicy;
  readonly timeoutMinutes: number;
  readonly resumeConversationId: string | undefined;
  readonly eventsPath: string;
  readonly stderrPath: string;
}

/** Permission rules in the provider-neutral `action(target)` form Antigravity uses. */
export interface AgentPolicy {
  readonly allow: readonly string[];
  readonly deny: readonly string[];
}

export interface RunHandle {
  readonly pid: number;
  /** The command line without the brief (safe to store and show). */
  readonly displayCommand: readonly string[];
  readonly exited: Promise<{ readonly exitCode: number | null; readonly signal: NodeJS.Signals | null }>;
}

export interface AgentProvider {
  readonly id: string;
  readonly displayName: string;
  describe(options?: { readonly refresh?: boolean }): Promise<ProviderDescription>;
  /**
   * Throws MODEL_UNAVAILABLE or EFFORT_UNSUPPORTED. When the alias is missing from the account, it may resolve to
   * another alias of the same vendor and says so in `fallbackFrom`; it never switches vendors.
   */
  resolveModel(alias: ModelAlias, effort: Effort): Promise<ResolvedModel>;
  start(spec: RunSpec): Promise<RunHandle>;
  /** The account's quota right now, without a model call; undefined when the provider cannot tell. Never throws. */
  readQuota(): Promise<QuotaSnapshot | undefined>;
  parseEventLine(line: string): ProviderEvent | undefined;
  /** A string that identifies the provider's process in `ps` output (used to detect PID reuse). */
  readonly processMarker: string;
}

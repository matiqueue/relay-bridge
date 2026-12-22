import {
  EFFORTS,
  type AliasResolution,
  type Effort,
  type ModelAlias,
  type ModelVariant,
  type OrchestratorResolution,
} from "../types.js";
import {
  MODEL_CATALOG,
  ORCHESTRATOR_BASE_FAMILY,
  ORCHESTRATOR_LABEL,
  RETIRED_PLANNER_FAMILIES,
  type ModelFamily,
} from "./catalog.js";

/**
 * Model discovery for the Antigravity CLI. Nothing here hardcodes a model identifier or a family: `agy models` lists
 * the account's models as "<id>\t<label>", and an alias is matched by the vendor and family of its catalog entry
 * (catalog.ts), in the id or the label, whichever order the vendor writes them in: "gemini-4-neon-high" /
 * "Gemini 4 Neon (High)", "claude-sonnet-5-5-high" / "Claude Sonnet 5.5 (High)", or without a version at all:
 * "gemini-helium-high" / "Gemini Helium (High)". When the account has several generations of a family, the newest
 * one is used (a versioned generation is newer than an unversioned one). Orchestrator variants ("Orchestrator (Neon)", "Orchestrator
 * (Carbon)") never match a family: they are found by `resolveOrchestrator`. Families without an alias (Argon, Flash,
 * GPT-OSS) are never used.
 */
export interface ListedModel {
  readonly id: string;
  readonly label: string;
}

export function parseModelList(stdout: string): ListedModel[] {
  const models: ListedModel[] = [];
  for (const raw of stdout.split("\n")) {
    const line = raw.trimEnd();
    if (!line.trim() || /^fetching\b/i.test(line.trim())) continue;
    const tab = line.indexOf("\t");
    const [id, label] =
      tab >= 0
        ? [line.slice(0, tab).trim(), line.slice(tab + 1).trim()]
        : (line.trim().split(/\s{2,}/) as [string, string?]);
    if (!id || /\s/.test(id)) continue;
    models.push({ id, label: label?.trim() || id });
  }
  return models;
}

const EFFORT_BY_LABEL: Readonly<Record<string, Effort>> = {
  low: "low",
  medium: "medium",
  high: "high",
  xhigh: "xhigh",
  "extra high": "xhigh",
  extra: "xhigh",
  max: "max",
};

interface Candidate extends ModelVariant {
  readonly version: number[];
  readonly familyLabel: string;
}

/**
 * The id and the label of one family. Both have the same groups: 1 the version when it comes before the family
 * name (Gemini 4), 2 the version when it comes after it (Claude), 3 the effort. Neither version group takes part for
 * a family without a version (Gemini Helium).
 */
interface FamilyPatterns {
  readonly id: RegExp;
  readonly label: RegExp;
}

/** "4", "3.8"; ids write "5.5" as "5-5". */
const LABEL_VERSION = String.raw`\d+(?:\.\d+)*`;
const ID_VERSION = String.raw`\d+(?:[.-]\d+)*`;

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function familyPatterns({ vendor, family }: ModelFamily): FamilyPatterns {
  const v = escapeRegExp(vendor);
  const f = escapeRegExp(family);
  return {
    id: new RegExp(`^${v}-(?:(${ID_VERSION})-${f}|${f}(?:-(${ID_VERSION}))?)-(${EFFORTS.join("|")})$`, "i"),
    label: new RegExp(`^${v}\\s+(?:(${LABEL_VERSION})\\s+${f}|${f}(?:\\s+(${LABEL_VERSION}))?)\\s*\\(([^)]+)\\)$`, "i"),
  };
}

function familyLabel(spec: ModelFamily, match: RegExpExecArray, versionLabel: string): string {
  if (match[1] !== undefined) return `${spec.vendor} ${versionLabel} ${spec.family}`;
  if (match[2] !== undefined) return `${spec.vendor} ${spec.family} ${versionLabel}`;
  return `${spec.vendor} ${spec.family}`;
}

function parseCandidate(model: ListedModel, spec: ModelFamily, patterns: FamilyPatterns): Candidate | undefined {
  // The id decides when both match, as it always has; the label covers ids in a format nobody announced
  const match = patterns.id.exec(model.id) ?? patterns.label.exec(model.label);
  if (!match) return undefined;
  const effort = EFFORT_BY_LABEL[(match[3] ?? "").toLowerCase()];
  if (!effort) return undefined;
  const versionText = match[1] ?? match[2];
  // A family without a version is one generation; any versioned generation of it counts as newer
  const version = versionText === undefined ? [] : versionText.split(/[.-]/).map(Number);
  return {
    modelId: model.id,
    label: model.label,
    effort,
    version,
    familyLabel: familyLabel(spec, match, version.join(".")),
  };
}

function compareVersions(a: readonly number[], b: readonly number[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

export function effortRank(effort: Effort): number {
  return EFFORTS.indexOf(effort);
}

export function resolveAlias(models: readonly ListedModel[], alias: ModelAlias): AliasResolution {
  const spec = MODEL_CATALOG[alias];
  const patterns = familyPatterns(spec);
  const candidates = models
    .map((model) => parseCandidate(model, spec, patterns))
    .filter((c): c is Candidate => c !== undefined);
  if (candidates.length === 0) {
    return {
      alias,
      vendor: spec.vendor,
      available: false,
      family: undefined,
      variants: [],
      efforts: [],
      note: `No ${spec.vendor} ${spec.family} model is available to the signed-in Antigravity account (agy models lists none).`,
    };
  }
  const newest = candidates.reduce((best, c) => (compareVersions(c.version, best.version) > 0 ? c : best));
  const family = candidates.filter((c) => compareVersions(c.version, newest.version) === 0);
  const byEffort = new Map<Effort, Candidate>();
  for (const c of family) if (!byEffort.has(c.effort)) byEffort.set(c.effort, c);
  const variants = [...byEffort.values()]
    .sort((a, b) => effortRank(a.effort) - effortRank(b.effort))
    .map(({ modelId, label, effort }) => ({ modelId, label, effort }));
  return {
    alias,
    vendor: spec.vendor,
    available: true,
    family: newest.familyLabel,
    variants,
    efforts: variants.map((v) => v.effort),
    note: undefined,
  };
}

/** The Orchestrator variants the account lists, retired planners left out. */
export function resolveOrchestrator(models: readonly ListedModel[]): OrchestratorResolution {
  const variants = models
    .filter((m) => {
      const family = ORCHESTRATOR_LABEL.exec(m.label)?.[1];
      return family !== undefined && !RETIRED_PLANNER_FAMILIES.includes(family);
    })
    .map(({ id, label }) => ({ modelId: id, label }));
  return {
    available: variants.length > 0,
    variants,
    note: variants.length > 0 ? undefined : "The signed-in Antigravity account lists no Orchestrator (agy models).",
  };
}

/** The variant to start for a planner: its own ("Orchestrator (Carbon)"), else Neon's, else any. */
export function orchestratorFor(resolution: OrchestratorResolution, plannerFamily: string) {
  const byFamily = (family: string) =>
    resolution.variants.find((v) => ORCHESTRATOR_LABEL.exec(v.label)?.[1]?.toLowerCase() === family.toLowerCase());
  return byFamily(plannerFamily) ?? byFamily(ORCHESTRATOR_BASE_FAMILY) ?? resolution.variants[0];
}

/** Models the account has that are neither alias, for transparency in list_available_models. */
export function otherModels(
  models: readonly ListedModel[],
  used: readonly AliasResolution[],
  orchestrator?: OrchestratorResolution,
): string[] {
  const usedIds = new Set([
    ...used.flatMap((r) => r.variants.map((v) => v.modelId)),
    ...(orchestrator?.variants.map((v) => v.modelId) ?? []),
  ]);
  return models.filter((m) => !usedIds.has(m.id)).map((m) => m.label);
}

/**
 * Parses `agy -p /effort --output-format json --model <id>`:
 * {"command":{"name":"effort","data":{"adjustable":true,"current":"high","available":["low","medium","high","xhigh"]}}}
 */
export function parseEffortProbe(stdout: string): { adjustable: boolean; available: Effort[] } | undefined {
  try {
    const parsed = JSON.parse(stdout.trim()) as {
      command?: { name?: string; data?: { adjustable?: unknown; available?: unknown } };
    };
    const data = parsed.command?.name === "effort" ? parsed.command.data : undefined;
    if (!data || !Array.isArray(data.available)) return undefined;
    const available = data.available.filter(
      (e): e is Effort => typeof e === "string" && (EFFORTS as readonly string[]).includes(e),
    );
    return { adjustable: data.adjustable === true, available };
  } catch {
    return undefined;
  }
}

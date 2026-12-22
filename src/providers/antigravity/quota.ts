import type { AliasResolution, ModelAlias, QuotaPool, QuotaSnapshot, QuotaWindow } from "../types.js";

/**
 * Reads `agy -p /usage --output-format json` (answered locally, no model call):
 *
 *   {"command":{"name":"usage","data":{"groups":[{"name":"Gemini Models",
 *     "description":"Models within this group: Gemini 4 Neon, Gemini 4 Carbon, …",
 *     "buckets":[{"id":"gemini-weekly","window":"weekly","remaining_fraction":0.42,"reset_time":"2026-12-03T08:04:12Z"},
 *                {"id":"gemini-5h","window":"5h","disabled":true,"remaining_fraction":1}]}, …]}}}
 *
 * A pool is matched to the aliases whose family ("Gemini 4 Neon", "Claude Sonnet 5.5") its description lists, with
 * or without the version (CLI 1.6 lists "Gemini Neon", "Gemini Helium"); pool names are never hardcoded. An
 * untouched window reports the epoch as its reset time: that is no reset time.
 */
const MEMBERS = /models within this group:\s*(.+)$/i;

export function parseUsage(
  stdout: string,
  aliases: readonly AliasResolution[],
  takenAt: string,
): QuotaSnapshot | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout.trim());
  } catch {
    return undefined;
  }
  const command = record(record(parsed)?.command);
  const groups = command?.name === "usage" ? record(command.data)?.groups : undefined;
  if (!Array.isArray(groups)) return undefined;
  const pools = groups.flatMap((group): QuotaPool[] => {
    const g = record(group);
    const name = typeof g?.name === "string" ? g.name : undefined;
    if (!g || !name) return [];
    const models = members(g.description);
    return [{ name, models, aliases: aliasesIn(models, aliases), windows: windows(g.buckets) }];
  });
  return { takenAt, pools };
}

function members(description: unknown): string[] {
  const list = typeof description === "string" ? MEMBERS.exec(description)?.[1] : undefined;
  return list
    ? list
        .split(",")
        .map((name) => name.trim())
        .filter(Boolean)
    : [];
}

/** "Gemini 4 Neon" and "Gemini Neon" → "gemini neon"; "Claude Sonnet 5.5" → "claude sonnet". */
function withoutVersion(name: string): string {
  return name
    .toLowerCase()
    .split(/\s+/)
    .filter((word) => word && !/^\d+(?:\.\d+)*$/.test(word))
    .join(" ");
}

function aliasesIn(models: readonly string[], aliases: readonly AliasResolution[]): ModelAlias[] {
  const names = new Set(models.map(withoutVersion));
  return aliases.filter((a) => a.family !== undefined && names.has(withoutVersion(a.family))).map((a) => a.alias);
}

function windows(buckets: unknown): QuotaWindow[] {
  if (!Array.isArray(buckets)) return [];
  return buckets.flatMap((bucket): QuotaWindow[] => {
    const b = record(bucket);
    const window = typeof b?.window === "string" ? b.window : typeof b?.id === "string" ? b.id : undefined;
    if (!b || !window) return [];
    const fraction = b.remaining_fraction;
    return [
      {
        window,
        remainingFraction: typeof fraction === "number" && Number.isFinite(fraction) ? fraction : undefined,
        resetsAt: resetTime(b.reset_time),
        disabled: b.disabled === true,
      },
    ];
  });
}

function resetTime(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const time = Date.parse(value);
  return Number.isFinite(time) && time > 0 ? value : undefined;
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

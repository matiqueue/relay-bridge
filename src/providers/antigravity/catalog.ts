import type { ModelAlias } from "../types.js";

/**
 * How each alias maps onto the account's model list. This is the only place that knows which model families exist:
 * `models.ts` matches any of them with one generic pattern, so a new family is one more entry here, not one more
 * regular expression. Nothing here is a model id — ids always come from `agy models`.
 */
export interface ModelFamily {
  /** The first word of the CLI's label: "Gemini" in "Gemini Neon (High)", "Claude" in "Claude Opus 5.5 (High)". */
  readonly vendor: string;
  /** The family's name in the label: "Neon", "Helium", "Sonnet". */
  readonly family: string;
  /**
   * Single models tried in order when this one is missing from the account, always of the same vendor. Orchestrator
   * roles never fall back.
   */
  readonly fallbacks: readonly ModelAlias[];
}

export const MODEL_CATALOG: Readonly<Record<ModelAlias, ModelFamily>> = {
  // Hydrogen's successor; its ids and labels carry no version ("gemini-helium-high", "Gemini Helium (High)")
  helium: { vendor: "Gemini", family: "Helium", fallbacks: ["hydrogen", "neon", "carbon"] },
  hydrogen: { vendor: "Gemini", family: "Hydrogen", fallbacks: ["helium", "neon", "carbon"] },
  neon: { vendor: "Gemini", family: "Neon", fallbacks: ["helium", "hydrogen", "carbon"] },
  carbon: { vendor: "Gemini", family: "Carbon", fallbacks: ["neon", "helium", "hydrogen"] },
  // Orchestrator roles only (planner and executor): standalone, Claude draws on a pool too small to work with
  opus: { vendor: "Claude", family: "Opus", fallbacks: [] },
  sonnet: { vendor: "Claude", family: "Sonnet", fallbacks: [] },
};

/**
 * The Orchestrator's variants are listed as "Orchestrator (<Planner>)". Its planner and executor are set in the run's
 * settings, so any variant can carry any planner; the one named after the planner is preferred, then Neon's (the CLI
 * keeps "Orchestrator (Neon)" when a planner without a variant of its own, such as Opus, is chosen).
 */
export const ORCHESTRATOR_LABEL = /^Orchestrator \(([^)]+)\)$/;
export const ORCHESTRATOR_BASE_FAMILY = "Neon";
/** Planners that left Antigravity; their variants are never used. */
export const RETIRED_PLANNER_FAMILIES: readonly string[] = ["Argon"];

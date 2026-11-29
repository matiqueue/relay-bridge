import type { ModelAlias } from "../types.js";

/**
 * How each alias maps onto the account's model list. This is the only place that knows which model families exist:
 * `models.ts` matches any of them with one generic pattern, so a new family is one more entry here, not one more
 * regular expression. Nothing here is a model id — ids always come from `agy models`.
 */
export interface ModelFamily {
  /** The first word of the CLI's label: "Gemini" in "Gemini 4 Neon (High)", "Claude" in "Claude Opus 5.5 (High)". */
  readonly vendor: string;
  /** The family's name in the label: "Neon", "Sonnet". */
  readonly family: string;
  /** Aliases tried in order when this one is missing from the account. Always of the same vendor. */
  readonly fallbacks: readonly ModelAlias[];
}

export const MODEL_CATALOG: Readonly<Record<ModelAlias, ModelFamily>> = {
  hydrogen: { vendor: "Gemini", family: "Hydrogen", fallbacks: ["neon", "carbon"] },
  neon: { vendor: "Gemini", family: "Neon", fallbacks: ["hydrogen", "carbon"] },
  carbon: { vendor: "Gemini", family: "Carbon", fallbacks: ["neon", "hydrogen"] },
};

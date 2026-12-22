import { describe, expect, it } from "vitest";
import { MODEL_CATALOG } from "../src/providers/antigravity/catalog.js";
import {
  orchestratorFor,
  otherModels,
  parseEffortProbe,
  parseModelList,
  resolveAlias,
  resolveOrchestrator,
} from "../src/providers/antigravity/models.js";
import { MODEL_ALIASES, playsRole } from "../src/providers/types.js";

// The format of `agy models` (1.5.16): a progress line, then "<id>\t<label>", in the CLI's own order
const LISTING = `Fetching available models...
gemini-4-neon-high\tGemini 4 Neon (High)
gemini-4-neon-xhigh\tGemini 4 Neon (XHigh)
gemini-4-neon-medium\tGemini 4 Neon (Medium)
gemini-4-neon-low\tGemini 4 Neon (Low)
gemini-4-carbon-medium\tGemini 4 Carbon (Medium)
gemini-4-carbon-high\tGemini 4 Carbon (High)
gemini-4-carbon-low\tGemini 4 Carbon (Low)
gemini-4-argon-medium\tGemini 4 Argon (Medium)
gemini-4-argon-high\tGemini 4 Argon (High)
gemini-4-argon-low\tGemini 4 Argon (Low)
gemini-4-hydrogen-high\tGemini 4 Hydrogen (High)
gemini-4-hydrogen-xhigh\tGemini 4 Hydrogen (XHigh)
gemini-4-hydrogen-medium\tGemini 4 Hydrogen (Medium)
gemini-4-hydrogen-low\tGemini 4 Hydrogen (Low)
gemini-pro-orchestrator-neon\tOrchestrator (Neon)
gemini-pro-orchestrator\tOrchestrator (Carbon)
gemini-pro-orchestrator-argon\tOrchestrator (Argon)
gemini-3.8-flash-high\tGemini 3.8 Flash (High)
claude-opus-5-5-high\tClaude Opus 5.5 (High)
`;

// `agy models` of a current account (1.6.0): labels without the version, and Helium without a version in its id too
const LISTING_1_6 = `Fetching available models...
gemini-4-neon-high\tGemini Neon (High)
gemini-4-neon-xhigh\tGemini Neon (XHigh)
gemini-4-neon-medium\tGemini Neon (Medium)
gemini-4-neon-low\tGemini Neon (Low)
gemini-4-carbon-medium\tGemini Carbon (Medium)
gemini-4-carbon-high\tGemini Carbon (High)
gemini-4-carbon-low\tGemini Carbon (Low)
gemini-helium-high\tGemini Helium (High)
gemini-helium-xhigh\tGemini Helium (XHigh)
gemini-helium-medium\tGemini Helium (Medium)
gemini-helium-low\tGemini Helium (Low)
gemini-4-hydrogen-high\tGemini Hydrogen (High)
gemini-4-hydrogen-xhigh\tGemini Hydrogen (XHigh)
gemini-4-hydrogen-medium\tGemini Hydrogen (Medium)
gemini-4-hydrogen-low\tGemini Hydrogen (Low)
gemini-pro-orchestrator-neon\tOrchestrator (Neon)
gemini-pro-orchestrator\tOrchestrator (Carbon)
claude-opus-5-5-low\tClaude Opus 5.5 (Low)
claude-opus-5-5-medium\tClaude Opus 5.5 (Medium)
claude-opus-5-5-high\tClaude Opus 5.5 (High)
claude-sonnet-5-5-low\tClaude Sonnet 5.5 (Low)
claude-sonnet-5-5-medium\tClaude Sonnet 5.5 (Medium)
claude-sonnet-5-5-high\tClaude Sonnet 5.5 (High)
`;

describe("parseModelList", () => {
  it("reads ids and labels and skips the progress line", () => {
    const models = parseModelList(LISTING);
    expect(models).toHaveLength(19);
    expect(models[0]).toEqual({ id: "gemini-4-neon-high", label: "Gemini 4 Neon (High)" });
  });

  it("also reads space-aligned columns", () => {
    expect(parseModelList("gemini-4-neon-low            Gemini 4 Neon (Low)\n")).toEqual([
      { id: "gemini-4-neon-low", label: "Gemini 4 Neon (Low)" },
    ]);
  });
});

describe("resolveAlias", () => {
  const models = parseModelList(LISTING);

  it("maps neon to its variants ordered by effort, never to the orchestrator", () => {
    const neon = resolveAlias(models, "neon");
    expect(neon.available).toBe(true);
    expect(neon.family).toBe("Gemini 4 Neon");
    expect(neon.efforts).toEqual(["low", "medium", "high", "xhigh"]);
    expect(neon.variants.map((v) => v.modelId)).toEqual([
      "gemini-4-neon-low",
      "gemini-4-neon-medium",
      "gemini-4-neon-high",
      "gemini-4-neon-xhigh",
    ]);
    expect(neon.variants.some((v) => v.modelId.includes("orchestrator"))).toBe(false);
  });

  it("maps hydrogen and carbon to their own families and the levels the account has", () => {
    const hydrogen = resolveAlias(models, "hydrogen");
    expect(hydrogen.family).toBe("Gemini 4 Hydrogen");
    expect(hydrogen.efforts).toEqual(["low", "medium", "high", "xhigh"]);
    expect(hydrogen.variants.every((v) => v.modelId.startsWith("gemini-4-hydrogen-"))).toBe(true);
    const carbon = resolveAlias(models, "carbon");
    expect(carbon.family).toBe("Gemini 4 Carbon");
    expect(carbon.efforts).toEqual(["low", "medium", "high"]);
    expect(carbon.variants.map((v) => v.modelId)).toEqual([
      "gemini-4-carbon-low",
      "gemini-4-carbon-medium",
      "gemini-4-carbon-high",
    ]);
  });

  it("never maps an alias to Argon or to the Carbon orchestrator", () => {
    const ids = MODEL_ALIASES.flatMap((alias) => resolveAlias(models, alias).variants.map((v) => v.modelId));
    expect(ids.some((id) => id.includes("argon"))).toBe(false);
    expect(ids).not.toContain("gemini-pro-orchestrator");
  });

  it("uses the newest generation when several are listed", () => {
    const mixed = parseModelList(
      "gemini-4-neon-high\tGemini 4 Neon (High)\ngemini-5-neon-medium\tGemini 5 Neon (Medium)\n",
    );
    const neon = resolveAlias(mixed, "neon");
    expect(neon.family).toBe("Gemini 5 Neon");
    expect(neon.efforts).toEqual(["medium"]);
  });

  it("matches a family whose ids and labels carry no version (Helium)", () => {
    const helium = resolveAlias(parseModelList(LISTING_1_6), "helium");
    expect(helium.available).toBe(true);
    expect(helium.family).toBe("Gemini Helium");
    expect(helium.efforts).toEqual(["low", "medium", "high", "xhigh"]);
    expect(helium.variants.map((v) => v.modelId)).toEqual([
      "gemini-helium-low",
      "gemini-helium-medium",
      "gemini-helium-high",
      "gemini-helium-xhigh",
    ]);
    expect(helium.variants[2]?.label).toBe("Gemini Helium (High)");
    // Hydrogen's ids still carry the version even where 1.6.0's labels drop it
    expect(resolveAlias(parseModelList(LISTING_1_6), "hydrogen").family).toBe("Gemini 4 Hydrogen");
    expect(resolveAlias(models, "helium").available).toBe(false);
  });

  it("prefers a versioned generation over an unversioned one, and matches unversioned labels", () => {
    const mixed = parseModelList(
      "gemini-helium-high\tGemini Helium (High)\ngemini-2-helium-medium\tGemini 2 Helium (Medium)\n",
    );
    expect(resolveAlias(mixed, "helium")).toMatchObject({ family: "Gemini 2 Helium", efforts: ["medium"] });
    expect(resolveAlias(parseModelList("helium-preview\tGemini Helium (Low)\n"), "helium").variants).toEqual([
      { modelId: "helium-preview", label: "Gemini Helium (Low)", effort: "low" },
    ]);
  });

  it("uses every model a 1.6.0 account lists", () => {
    const current = parseModelList(LISTING_1_6);
    const used = MODEL_ALIASES.map((alias) => resolveAlias(current, alias));
    expect(used.every((r) => r.available)).toBe(true);
    expect(otherModels(current, used, resolveOrchestrator(current))).toEqual([]);
  });

  it("matches by label when the id format changes", () => {
    const renamed = parseModelList("neon-2027-preview\tGemini 4.5 Neon (High)\n");
    expect(resolveAlias(renamed, "neon").variants).toEqual([
      { modelId: "neon-2027-preview", label: "Gemini 4.5 Neon (High)", effort: "high" },
    ]);
  });

  it("reports an unavailable alias instead of substituting another model", () => {
    const withoutCarbon = models.filter((m) => !m.id.includes("carbon"));
    const carbon = resolveAlias(withoutCarbon, "carbon");
    expect(carbon.available).toBe(false);
    expect(carbon.variants).toEqual([]);
    expect(carbon.note).toMatch(/No Gemini Carbon model/);
  });

  it("lists the remaining models for transparency", () => {
    const used = MODEL_ALIASES.map((alias) => resolveAlias(models, alias));
    expect(otherModels(models, used, resolveOrchestrator(models))).toEqual([
      "Gemini 4 Argon (Medium)",
      "Gemini 4 Argon (High)",
      "Gemini 4 Argon (Low)",
      "Orchestrator (Argon)",
      "Gemini 3.8 Flash (High)",
    ]);
  });
});

describe("resolveOrchestrator", () => {
  const models = parseModelList(LISTING);

  it("finds the Orchestrator variants and leaves retired planners out", () => {
    expect(resolveOrchestrator(models)).toEqual({
      available: true,
      variants: [
        { modelId: "gemini-pro-orchestrator-neon", label: "Orchestrator (Neon)" },
        { modelId: "gemini-pro-orchestrator", label: "Orchestrator (Carbon)" },
      ],
      note: undefined,
    });
    expect(resolveOrchestrator(models.filter((m) => !m.label.startsWith("Orchestrator"))).available).toBe(false);
  });

  it("starts the planner's own variant, else Neon's", () => {
    const orchestrator = resolveOrchestrator(models);
    expect(orchestratorFor(orchestrator, "Carbon")?.modelId).toBe("gemini-pro-orchestrator");
    expect(orchestratorFor(orchestrator, "Neon")?.modelId).toBe("gemini-pro-orchestrator-neon");
    expect(orchestratorFor(orchestrator, "Opus")?.modelId).toBe("gemini-pro-orchestrator-neon");
  });
});

describe("MODEL_CATALOG", () => {
  it("has exactly one entry per alias", () => {
    expect(Object.keys(MODEL_CATALOG).sort()).toEqual([...MODEL_ALIASES].sort());
  });

  it("falls back only between single models, never for an Orchestrator-only role", () => {
    for (const alias of MODEL_ALIASES) {
      const { fallbacks } = MODEL_CATALOG[alias];
      if (!playsRole(alias, "single")) expect(fallbacks, alias).toEqual([]);
      for (const fallback of fallbacks) expect(playsRole(fallback, "single"), `${alias} -> ${fallback}`).toBe(true);
    }
  });

  it("only falls back within the same vendor, never to itself", () => {
    for (const alias of MODEL_ALIASES) {
      const { vendor, fallbacks } = MODEL_CATALOG[alias];
      expect(fallbacks, alias).not.toContain(alias);
      for (const fallback of fallbacks) expect(MODEL_CATALOG[fallback].vendor, `${alias} -> ${fallback}`).toBe(vendor);
    }
  });
});

describe("parseEffortProbe", () => {
  it("reads the levels from `agy -p /effort --output-format json`", () => {
    const out =
      '{"conversation_id":"","status":"SUCCESS","response":"high\\n","command":{"name":"effort","data":{"adjustable":true,"current":"high","available":["low","medium","high","xhigh"]}}}';
    expect(parseEffortProbe(out)).toEqual({ adjustable: true, available: ["low", "medium", "high", "xhigh"] });
  });

  it("ignores unknown levels and malformed output", () => {
    expect(
      parseEffortProbe('{"command":{"name":"effort","data":{"adjustable":true,"available":["low","turbo"]}}}'),
    ).toEqual({
      adjustable: true,
      available: ["low"],
    });
    expect(parseEffortProbe("not json")).toBeUndefined();
    expect(parseEffortProbe('{"command":{"name":"model"}}')).toBeUndefined();
  });
});

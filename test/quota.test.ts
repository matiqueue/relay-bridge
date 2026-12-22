import { describe, expect, it } from "vitest";
import { parseUsage } from "../src/providers/antigravity/quota.js";
import type { AliasResolution, ModelAlias } from "../src/providers/types.js";

// The shape of `agy -p /usage --output-format json` (CLI 1.5.19), with the Gemini weekly limit exhausted
const USAGE = JSON.stringify({
  conversation_id: "",
  status: "SUCCESS",
  response: "Gemini Models\tWeekly Limit Remaining\t0%\t2026-12-03T08:04:12Z\n",
  usage: { input_tokens: 0, output_tokens: 0, thinking_tokens: 0, cache_read_tokens: 0, total_tokens: 0 },
  command: {
    name: "usage",
    data: {
      description: "Within each group, models share a weekly limit and a 5-hour limit.",
      groups: [
        {
          name: "Gemini Models",
          description:
            "Models within this group: Gemini 4 Neon, Gemini 4 Carbon, Gemini 4 Argon, Gemini 4 Hydrogen, Orchestrator (Neon), Orchestrator (Carbon), Orchestrator (Argon), Gemini 3.8 Flash",
          buckets: [
            {
              id: "gemini-weekly",
              name: "Weekly Limit Remaining",
              window: "weekly",
              remaining_fraction: 0,
              reset_time: "2026-12-03T08:04:12Z",
            },
            { id: "gemini-5h", name: "Five Hour Limit Remaining", window: "5h", disabled: true, remaining_fraction: 1 },
          ],
        },
        {
          name: "Claude and GPT models",
          description: "Models within this group: Claude Opus 5.5, Claude Sonnet 5.5, GPT-OSS 120B",
          buckets: [
            { id: "3p-weekly", window: "weekly", remaining_fraction: 1, reset_time: "1970-01-01T00:00:00Z" },
            { id: "3p-5h", window: "5h", remaining_fraction: 0.5, reset_time: "2026-11-29T09:11:24Z" },
          ],
        },
      ],
    },
  },
});

function resolution(alias: ModelAlias, family: string | undefined): AliasResolution {
  return { alias, vendor: "", available: family !== undefined, family, variants: [], efforts: [], note: undefined };
}

// Carbon is unavailable on this account: an alias without a family belongs to no pool
const ALIASES = [
  resolution("hydrogen", "Gemini 4 Hydrogen"),
  resolution("neon", "Gemini 4 Neon"),
  resolution("carbon", undefined),
];

describe("parseUsage", () => {
  it("reads each pool's windows and maps the pool to the aliases its models belong to", () => {
    const snapshot = parseUsage(USAGE, ALIASES, "2026-11-29T05:00:00.000Z");
    expect(snapshot?.takenAt).toBe("2026-11-29T05:00:00.000Z");
    expect(snapshot?.pools).toEqual([
      {
        name: "Gemini Models",
        models: [
          "Gemini 4 Neon",
          "Gemini 4 Carbon",
          "Gemini 4 Argon",
          "Gemini 4 Hydrogen",
          "Orchestrator (Neon)",
          "Orchestrator (Carbon)",
          "Orchestrator (Argon)",
          "Gemini 3.8 Flash",
        ],
        aliases: ["hydrogen", "neon"],
        windows: [
          { window: "weekly", remainingFraction: 0, resetsAt: "2026-12-03T08:04:12Z", disabled: false },
          { window: "5h", remainingFraction: 1, resetsAt: undefined, disabled: true },
        ],
      },
      {
        name: "Claude and GPT models",
        models: ["Claude Opus 5.5", "Claude Sonnet 5.5", "GPT-OSS 120B"],
        aliases: [],
        windows: [
          { window: "weekly", remainingFraction: 1, resetsAt: undefined, disabled: false },
          { window: "5h", remainingFraction: 0.5, resetsAt: "2026-11-29T09:11:24Z", disabled: false },
        ],
      },
    ]);
  });

  it("maps families listed without their version (CLI 1.6.0) to the aliases, Helium included", () => {
    const current = JSON.stringify({
      command: {
        name: "usage",
        data: {
          groups: [
            {
              name: "Gemini Models",
              description:
                "Models within this group: Gemini Neon, Gemini Carbon, Gemini Helium, Gemini Hydrogen, Orchestrator (Neon), Orchestrator (Carbon)",
              buckets: [{ id: "gemini-weekly", window: "weekly", remaining_fraction: 1 }],
            },
            {
              name: "Claude and GPT models",
              description: "Models within this group: Claude Opus 5.5, Claude Sonnet 5.5",
              buckets: [{ id: "3p-weekly", window: "weekly", remaining_fraction: 1 }],
            },
          ],
        },
      },
    });
    const aliases = [
      resolution("helium", "Gemini Helium"),
      resolution("hydrogen", "Gemini 4 Hydrogen"),
      resolution("neon", "Gemini 4 Neon"),
      resolution("carbon", "Gemini 4 Carbon"),
      resolution("opus", "Claude Opus 5.5"),
    ];
    const pools = parseUsage(current, aliases, "now")?.pools;
    expect(pools?.map((p) => p.aliases)).toEqual([["helium", "hydrogen", "neon", "carbon"], ["opus"]]);
  });

  it("returns nothing for output that is not the usage command", () => {
    expect(parseUsage("not json", ALIASES, "now")).toBeUndefined();
    expect(parseUsage('{"command":{"name":"effort","data":{}}}', ALIASES, "now")).toBeUndefined();
  });
});

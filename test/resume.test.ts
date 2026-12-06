import { describe, expect, it } from "vitest";
import { isQuotaError } from "../src/errors.js";
import { countsAsContinuation, resetFromMessage, resumePrompt, resumeWarning } from "../src/tasks/resume.js";

describe("resuming a conversation", () => {
  it("does not count a quota stop against the continuation limit", () => {
    expect(countsAsContinuation("quota")).toBe(false);
    expect(countsAsContinuation("denied")).toBe(true);
    expect(countsAsContinuation("unfinished")).toBe(true);
  });

  it("starts every prompt the same way and tells a quota stop to pick up where it left off", () => {
    for (const reason of ["denied", "unfinished", "quota"] as const) {
      expect(resumePrompt(reason, [])).toMatch(/^Relay Bridge: your last turn ended/);
    }
    expect(resumePrompt("quota", [])).toMatch(/without redoing finished steps/);
    expect(resumePrompt("denied", ["gh api user"])).toContain("gh api user");
    expect(resumeWarning("quota", [], 0, "2026-12-03T08:04:12.000Z")).toMatch(/expected 2026-12-03/);
  });

  it("reads the reset time from the CLI's quota message", () => {
    const now = Date.parse("2026-12-01T10:00:00.000Z");
    expect(resetFromMessage("Individual quota reached. … Resets in 1h2m3s.", now)).toBe("2026-12-01T11:02:03.000Z");
    expect(resetFromMessage("Third-party quota reached. Resets in 46m3s.", now)).toBe("2026-12-01T10:46:03.000Z");
    expect(resetFromMessage("Resets in 139h19m21s", now)).toBe("2026-12-07T05:19:21.000Z");
    expect(resetFromMessage("5-hour usage limit reached. It will fully refresh in 4 hours, 49 minutes.", now)).toBe(
      "2026-12-01T14:49:00.000Z",
    );
    expect(resetFromMessage("Weekly limit will fully refresh in 6 days, 23 hours.", now)).toBe(
      "2026-12-08T09:00:00.000Z",
    );
    expect(isQuotaError("5-hour usage limit reached")).toBe(true);
    expect(resetFromMessage("429 Too Many Requests", now)).toBeUndefined();
  });
});

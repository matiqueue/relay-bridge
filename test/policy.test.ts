import { describe, expect, it } from "vitest";
import { ARGUMENT_POSITIONS, wordAnywhereAfter, wordsRule } from "../src/providers/antigravity/command-rules.js";
import { buildPolicy, buildSessionSettings, type PolicyInput } from "../src/providers/antigravity/policy.js";

const base: PolicyInput = {
  mode: "modify",
  repository: "/work/repo",
  gitCommonDir: "/work/repo/.git",
  referenceDirectories: ["/work/reference"],
  temporaryDirectory: "/state/tasks/rb-1/tmp",
  gitConfigPaths: ["/home/u/.gitconfig"],
  allowCommit: true,
  allowPush: true,
  allowPullRequest: false,
  extraAllowRules: [],
};

/**
 * The CLI's matching (Antigravity CLI 1.5.19, as documented and confirmed with probe runs): a command line is split
 * into shell words and into commands at `&&`, `||`, `;` and `|`; a rule matches a command when its words are a prefix
 * of the command's words — literally for `command(<words>)`, as one anchored expression per word for
 * `command(regex:<words>)`. Backslashes have no meaning in the CLI's patterns, so they are not emulated either.
 */
function shellWords(line: string): string[] {
  const words: string[] = [];
  let current: string | undefined;
  let quote: string | undefined;
  for (const char of line) {
    if (quote) {
      if (char === quote) quote = undefined;
      else current = (current ?? "") + char;
    } else if (char === "'" || char === '"') {
      quote = char;
      current ??= "";
    } else if (/\s/.test(char)) {
      if (current !== undefined) words.push(current);
      current = undefined;
    } else {
      current = (current ?? "") + char;
    }
  }
  if (current !== undefined) words.push(current);
  return words;
}

function commandsOf(line: string): string[][] {
  const commands: string[][] = [[]];
  for (const word of shellWords(line)) {
    if (["&&", "||", ";", "|"].includes(word)) commands.push([]);
    else commands.at(-1)!.push(word);
  }
  return commands.filter((c) => c.length > 0);
}

function ruleMatches(rule: string, words: readonly string[]): boolean {
  const body = /^command\((.*)\)$/.exec(rule)?.[1];
  if (body === undefined) return false;
  const isRegex = body.startsWith("regex:");
  const parts = (isRegex ? body.slice("regex:".length) : body).split(" ");
  if (parts.length > words.length) return false;
  return parts.every((part, i) => (isRegex ? new RegExp(`^(?:${part})$`).test(words[i]!) : part === words[i]));
}

const denied = (rules: readonly string[], commandLine: string) =>
  commandsOf(commandLine).some((words) => rules.some((rule) => ruleMatches(rule, words)));

/** May the command line leave the sandbox: every command in it is allowed and no deny rule matches (Deny > Allow). */
const allowedOutside = (policy: { allow: readonly string[]; deny: readonly string[] }, commandLine: string) =>
  commandsOf(commandLine).every((words) => policy.allow.some((rule) => ruleMatches(rule, words))) &&
  !denied(policy.deny, commandLine);

describe("buildPolicy (modify)", () => {
  const policy = buildPolicy(base);

  it.each([
    "git push --force origin relay/x",
    "git push origin relay/x --force",
    "git push origin relay/x -f",
    "git push --force-with-lease origin relay/x",
    "git push origin +relay/x",
    "git push origin :relay/x",
    "git push origin --delete relay/x",
    "git push origin main",
    "git push origin HEAD:main",
    "git push origin relay/x:refs/heads/dev",
    "git push -u origin relay/x --force",
    "git push -u origin relay/x --force-with-lease=relay/x",
    "git push -u origin HEAD:dev",
    "git -C /work/repo push origin main",
    "git -c push.default=current push --force",
    "git status && git push origin prod",
    "git push --mirror",
    "git reset --hard HEAD~1",
    "git clean -fdx",
    "git branch -D feature",
    "git worktree remove ../other",
    "git config --global user.email x",
    "gh pr merge 12",
    "gh pr review --approve 12",
    "gh api -X DELETE repos/o/r",
    "gh repo delete o/r",
    "npm publish",
    "sudo rm -rf /",
    "rm -rf ~",
    "rm -r -f $HOME/",
  ])("denies %s", (commandLine) => {
    expect(denied(policy.deny, commandLine)).toBe(true);
  });

  it.each([
    "git push -u origin relay/rb-1-change",
    "git push -u origin HEAD",
    "git push origin HEAD:relay/rb-1-change",
    "git push origin flow/feature/012-dev-tools",
    "git push origin feature/main-menu",
    "git commit -m 'feat: add x'",
    "git status",
    "rm -rf node_modules",
    "npm run test",
  ])("does not deny %s", (commandLine) => {
    expect(denied(policy.deny, commandLine)).toBe(false);
  });

  it("lets git and pull request creation run outside the sandbox only when allowed", () => {
    expect(policy.allow).toContain("command(git)");
    expect(policy.allow).toContain("read_file(/home/u/.gitconfig)");
    expect(policy.allow).toContain("read_url(registry.npmjs.org)");
    expect(policy.allow).toContain("write_file(/state/tasks/rb-1/tmp)");
    expect(denied(policy.deny, "gh pr create --draft")).toBe(true);
    expect(denied(buildPolicy({ ...base, allowPullRequest: true }).deny, "gh pr create --draft")).toBe(false);
  });

  // Command lines delegated runs asked for, anonymised: each ended a turn before these rules existed
  it.each([
    "pnpm view @scope/config@0.0.1-dev.6 version",
    "pnpm view openapi-typescript dist-tags versions time --json",
    "npm view prettier version",
    "gh repo list some-org --json name,description,homepageUrl,repositoryTopics,isPrivate,isArchived --limit 200",
  ])("lets the network read %s leave the sandbox", (commandLine) => {
    expect(allowedOutside(policy, commandLine)).toBe(true);
  });

  it.each(["pnpm check", "pnpm --filter @scope/db build", "npx --yes prettier@3 --check .", "gh auth status"])(
    "keeps %s from leaving the sandbox",
    (commandLine) => {
      expect(allowedOutside(policy, commandLine)).toBe(false);
    },
  );

  describe("gh pr edit (pull requests allowed)", () => {
    const withPullRequests = buildPolicy({ ...base, allowPullRequest: true });

    it.each([
      'gh pr edit --title "docs: add the Relay Bridge section" --body-file /state/tasks/rb-1/tmp/pr.md',
      "gh pr edit --body-file '/state/tasks/rb-1/tmp/pr body.md'",
      'gh pr edit --title="Fix the 3 failing tests"',
      "gh pr edit -t 'feat: x' -F /state/tasks/rb-1/tmp/pr.md --add-label docs",
    ])("edits the task's own pull request: %s", (commandLine) => {
      expect(allowedOutside(withPullRequests, commandLine)).toBe(true);
    });

    it.each([
      'gh pr edit 8 --title "x" --body-file /state/tasks/rb-1/tmp/pr.md',
      "gh pr edit --title x 8",
      "gh pr edit https://github.com/o/r/pull/8 --title x",
      "gh pr edit other-branch --body x",
      "gh pr edit --base main",
      "gh pr edit -B prod",
      "gh pr edit --add-reviewer someone",
      "gh pr edit --title x --add-assignee someone",
    ])("does not reach other pull requests or the lead's fields: %s", (commandLine) => {
      expect(allowedOutside(withPullRequests, commandLine)).toBe(false);
    });

    it("is not available when the task may not open pull requests", () => {
      expect(allowedOutside(policy, "gh pr edit --title x")).toBe(false);
      expect(
        allowedOutside(buildPolicy({ ...base, allowPush: false, allowPullRequest: true }), "gh pr edit --title x"),
      ).toBe(false);
    });
  });

  it("denies pushing when push is off and committing when commit is off", () => {
    expect(denied(buildPolicy({ ...base, allowPush: false }).deny, "git push -u origin relay/x")).toBe(true);
    const noCommit = buildPolicy({ ...base, allowCommit: false, allowPush: false });
    expect(denied(noCommit.deny, "git commit -m x")).toBe(true);
  });

  it("keeps reference directories and git internals out of reach of file writes", () => {
    expect(policy.allow).toContain("read_file(/work/reference)");
    expect(policy.deny).toContain("write_file(/work/reference)");
    expect(policy.deny).toContain("write_file(/work/repo/.git)");
    expect(policy.deny).toContain("write_file(/work/repo/.git/hooks)");
  });

  it("adds the user's extra allow rules to modifying runs only", () => {
    const extra = { ...base, extraAllowRules: ["command(cargo build)"] };
    expect(buildPolicy(extra).allow).toContain("command(cargo build)");
    expect(buildPolicy({ ...extra, mode: "read_only" }).allow).not.toContain("command(cargo build)");
  });

  it("writes regex rules the way the CLI evaluates them: per word, no backslashes, no RE2-only gaps", () => {
    const rules = [...policy.deny, ...buildPolicy({ ...base, mode: "read_only" }).deny].filter((rule) =>
      rule.startsWith("command(regex:"),
    );
    expect(rules.length).toBeGreaterThan(0);
    for (const rule of rules) {
      expect(rule).not.toContain("\\");
      expect(rule).not.toMatch(/\(\?[=!<]/);
      for (const word of rule.slice("command(regex:".length, -1).split(" "))
        expect(() => new RegExp(word)).not.toThrow();
    }
  });
});

describe("buildPolicy (read_only)", () => {
  const policy = buildPolicy({ ...base, mode: "read_only" });

  it("mounts the repository read-only and denies writing to it", () => {
    expect(policy.allow).toContain("read_file(/work/repo)");
    expect(policy.deny).toContain("write_file(/work/repo)");
    expect(policy.allow).not.toContain("command(git)");
  });

  it.each([
    "git commit -m x",
    "git checkout -b x",
    "git -C /work/repo commit -m x",
    "git log --output=/tmp/x",
    "git log --oneline --output /tmp/x",
    "find . -delete",
    "find . -exec rm {} ;",
  ])("denies %s", (commandLine) => {
    expect(denied(policy.deny, commandLine)).toBe(true);
  });

  it("lets only network-reading commands leave the sandbox", () => {
    expect(policy.allow).toContain("command(gh pr view)");
    expect(policy.allow).toContain("command(pnpm view)");
    expect(policy.allow).toContain("command(gh repo list)");
    expect(policy.allow).not.toContain("command(cat)");
    expect(policy.allow).not.toContain("command(gh pr edit)");
    expect(denied(policy.deny, "git log --oneline -20")).toBe(false);
  });
});

describe("command rules in the CLI's word syntax", () => {
  it("refuses patterns the CLI cannot evaluate", () => {
    expect(() => wordsRule("git", "push\\s+x")).toThrow(/backslash/);
    expect(() => wordsRule("git push")).toThrow(/spaces/);
    expect(wordsRule("git", "push")).toBe("command(regex:git push)");
  });

  it("spells out every argument position of an 'anywhere' rule", () => {
    const rules = wordAnywhereAfter(["git", "push"], "--force");
    expect(rules).toHaveLength(ARGUMENT_POSITIONS);
    expect(rules[0]).toBe("command(regex:git push --force)");
    expect(rules[2]).toBe("command(regex:git push .* .* --force)");
  });
});

describe("buildSessionSettings", () => {
  it("turns the sandbox on for every run", () => {
    const policy = buildPolicy({ ...base, mode: "read_only" });
    expect(buildSessionSettings("read_only", policy)).toMatchObject({
      enableTerminalSandbox: true,
      toolPermission: "proceed-in-sandbox",
      allowNonWorkspaceAccess: false,
      permissions: { allow: policy.allow, deny: policy.deny },
    });
    expect(buildSessionSettings("modify", buildPolicy(base)).toolPermission).toBe("proceed-in-sandbox");
  });
});

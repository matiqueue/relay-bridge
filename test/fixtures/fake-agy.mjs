#!/usr/bin/env node
/**
 * A stand-in for the Antigravity CLI in tests. It speaks the same headless protocol (stream-json events on stdout,
 * diagnostics on stderr, the documented exit codes) and does real work in its working directory when asked: creating
 * files and git commits, so the task manager's verification runs against real repositories.
 *
 * The scenario comes from markers in the prompt, e.g. [[fake:commit]], [[fake:sleep:5]], [[fake:conv:missing]];
 * the last scenario marker wins (a revision's brief contains the original task and the new instructions).
 * FAKE_AGY_RECORD_DIR: every run writes its arguments there as <pid>.json.
 */
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const emit = (event) => process.stdout.write(`${JSON.stringify(event)}\n`);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// The shape of a current account's `agy models` (1.5.16, plus Helium as 1.6.0 lists it: no version in its id or
// label): Argon and the orchestrators are listed but never used
const MODELS = [
  ["gemini-4-neon-high", "Gemini 4 Neon (High)"],
  ["gemini-4-neon-xhigh", "Gemini 4 Neon (XHigh)"],
  ["gemini-4-neon-medium", "Gemini 4 Neon (Medium)"],
  ["gemini-4-neon-low", "Gemini 4 Neon (Low)"],
  ["gemini-3-neon-high", "Gemini 3 Neon (High)"],
  ["gemini-4-carbon-medium", "Gemini 4 Carbon (Medium)"],
  ["gemini-4-carbon-high", "Gemini 4 Carbon (High)"],
  ["gemini-4-carbon-low", "Gemini 4 Carbon (Low)"],
  ["gemini-4-argon-medium", "Gemini 4 Argon (Medium)"],
  ["gemini-4-argon-high", "Gemini 4 Argon (High)"],
  ["gemini-4-argon-low", "Gemini 4 Argon (Low)"],
  ["gemini-4-hydrogen-high", "Gemini 4 Hydrogen (High)"],
  ["gemini-4-hydrogen-xhigh", "Gemini 4 Hydrogen (XHigh)"],
  ["gemini-4-hydrogen-medium", "Gemini 4 Hydrogen (Medium)"],
  ["gemini-4-hydrogen-low", "Gemini 4 Hydrogen (Low)"],
  ["gemini-helium-high", "Gemini Helium (High)"],
  ["gemini-helium-xhigh", "Gemini Helium (XHigh)"],
  ["gemini-helium-medium", "Gemini Helium (Medium)"],
  ["gemini-helium-low", "Gemini Helium (Low)"],
  ["gemini-pro-orchestrator-neon", "Orchestrator (Neon)"],
  ["gemini-pro-orchestrator", "Orchestrator (Carbon)"],
  ["gemini-pro-orchestrator-argon", "Orchestrator (Argon)"],
  ["gemini-3.8-flash-high", "Gemini 3.8 Flash (High)"],
  ["claude-opus-5-5-low", "Claude Opus 5.5 (Low)"],
  ["claude-opus-5-5-medium", "Claude Opus 5.5 (Medium)"],
  ["claude-opus-5-5-high", "Claude Opus 5.5 (High)"],
  ["claude-sonnet-5-5-low", "Claude Sonnet 5.5 (Low)"],
  ["claude-sonnet-5-5-medium", "Claude Sonnet 5.5 (Medium)"],
  ["claude-sonnet-5-5-high", "Claude Sonnet 5.5 (High)"],
  ["gpt-oss-120b-medium", "GPT-OSS 120B (Medium)"],
];

if (args[0] === "--version") {
  process.stdout.write("1.5.25-fake\n");
  process.exit(0);
}

if (args[0] === "models") {
  if (process.env.FAKE_AGY_MODELS_FAIL === "auth") {
    process.stderr.write("error: authentication required: run agy to sign in\n");
    process.exit(1);
  }
  if (process.env.FAKE_AGY_MODELS_FAIL === "quota") {
    process.stderr.write("error: 429 resource_exhausted: quota limit reached\n");
    process.exit(1);
  }
  process.stdout.write("Fetching available models...\n");
  for (const [id, label] of MODELS) {
    if (process.env.FAKE_AGY_NO_CARBON === "1" && id.includes("carbon")) continue;
    if (process.env.FAKE_AGY_ONLY_HYDROGEN === "1" && !id.includes("hydrogen")) continue;
    if (process.env.FAKE_AGY_NO_MODELS === "1" && /helium|hydrogen|neon|carbon|opus|sonnet/.test(id)) continue;
    if (process.env.FAKE_AGY_NO_ORCHESTRATOR === "1" && id.includes("orchestrator")) continue;
    if (process.env.FAKE_AGY_NO_CLAUDE === "1" && id.startsWith("claude-")) continue;
    process.stdout.write(`${id}\t${label}\n`);
  }
  process.exit(0);
}

// `agy usage --json` (1.5.22+) and legacy `agy -p /usage`, answered locally like the real CLI.
// FAKE_AGY_QUOTA_FILE holds the Gemini pool's remaining weekly fraction (default 1); every model run takes 0.02 of it.
const quotaFile = process.env.FAKE_AGY_QUOTA_FILE;
const geminiRemaining = () => (quotaFile && existsSync(quotaFile) ? Number(readFileSync(quotaFile, "utf8")) : 1);
const emitUsage = () => {
  const bucket = (id, window, remaining_fraction) => ({
    id,
    name: window,
    window,
    remaining_fraction,
    reset_time: "2099-12-03T08:04:12Z",
  });
  emit({
    conversation_id: "",
    status: "SUCCESS",
    response: "",
    command: {
      name: "usage",
      data: {
        groups: [
          {
            name: "Gemini Models",
            description:
              "Models within this group: Gemini 4 Neon, Gemini 4 Carbon, Gemini 4 Argon, Gemini 4 Hydrogen, Gemini Helium, Orchestrator (Neon), Orchestrator (Carbon), Orchestrator (Argon)",
            buckets: [bucket("gemini-weekly", "weekly", geminiRemaining()), bucket("gemini-5h", "5h", 1)],
          },
          {
            name: "Claude and GPT models",
            description: "Models within this group: Claude Opus 5.5, Claude Sonnet 5.5, GPT-OSS 120B",
            buckets: [
              { id: "3p-weekly", window: "weekly", remaining_fraction: 1, reset_time: "1970-01-01T00:00:00Z" },
              { id: "3p-5h", window: "5h", remaining_fraction: 1, reset_time: "1970-01-01T00:00:00Z" },
            ],
          },
        ],
      },
    },
  });
  process.exit(0);
};

if (args[0] === "usage") emitUsage();

const prompt = flag("-p");
if (prompt === undefined) {
  process.stderr.write("fake-agy: only -p is supported\n");
  process.exit(2);
}

const model = flag("--model") ?? "gemini-4-neon-medium";

if (prompt === "/usage") emitUsage();
// An Orchestrator run draws on the Gemini pool, whatever its planner and executor
if (quotaFile && prompt !== "/effort" && model.startsWith("gemini-")) {
  writeFileSync(quotaFile, String(Math.max(0, geminiRemaining() - 0.02)));
}

if (prompt === "/effort") {
  const available = /carbon|argon|claude/.test(model) ? ["low", "medium", "high"] : ["low", "medium", "high", "xhigh"];
  const current = model.split("-").pop();
  emit({
    conversation_id: "",
    status: "SUCCESS",
    response: `${current}\n`,
    command: { name: "effort", data: { adjustable: true, current, available } },
  });
  process.exit(0);
}

if (process.env.FAKE_AGY_RECORD_DIR) {
  mkdirSync(process.env.FAKE_AGY_RECORD_DIR, { recursive: true });
  writeFileSync(
    path.join(process.env.FAKE_AGY_RECORD_DIR, `${process.pid}.json`),
    JSON.stringify({
      args,
      cwd: process.cwd(),
      env: { claude: Object.keys(process.env).filter((k) => k.startsWith("CLAUDE")) },
    }),
  );
}

// A continuation after a denied command: carry on (or end at a denial again with FAKE_AGY_ALWAYS_DENY=1)
const continuation = prompt.startsWith("Relay Bridge: your last turn ended");
const markers = [...prompt.matchAll(/\[\[fake:([a-z-]+)(?::([^\]]+))?\]\]/g)];
const scenarioMarkers = markers.filter((m) => m[1] !== "conv");
const scenario = continuation
  ? process.env.FAKE_AGY_ALWAYS_DENY === "1"
    ? "autodeny"
    : process.env.FAKE_AGY_ALWAYS_NOREPORT === "1"
      ? "noreport"
      : "continued"
  : (scenarioMarkers.at(-1)?.[1] ?? "commit");
const scenarioArg = scenarioMarkers.at(-1)?.[2];
const resume = flag("--conversation");
const conversationId =
  resume ?? (markers.some((m) => m[1] === "conv" && m[2] === "missing") ? `missing-${randomUUID()}` : randomUUID());

let step = 0;
// One model step's usage. Like CLI 1.5.19, the result of a resumed conversation reports the conversation's running
// total (here: a previous turn of 100 000 input tokens on top), while the steps report only this run
const usage = {
  input_tokens: 1200,
  output_tokens: 80,
  thinking_tokens: 40,
  cache_read_tokens: 3000,
  total_tokens: 1280,
};
const conversationUsage = resume
  ? { ...usage, input_tokens: usage.input_tokens + 100_000, total_tokens: usage.total_tokens + 100_000 }
  : usage;
const result = (fields) => ({
  event: "result",
  result: {
    conversation_id: conversationId,
    num_turns: resume ? 2 : 1,
    duration_seconds: 0.4,
    usage: conversationUsage,
    ...fields,
  },
});
const tool = (name, parameters, output, error) =>
  emit({
    event: "step_update",
    step_update: {
      conversation_id: conversationId,
      step_index: step++,
      state: "DONE",
      step_type: "tool",
      tool_name: name,
      tool_info: { name, parameters, output, ...(error ? { error: { type: "permission", message: error } } : {}) },
    },
  });

if (resume?.startsWith("missing-")) {
  emit(result({ status: "ERROR", response: "", error: `conversation ${resume} not found` }));
  process.stderr.write(`error: conversation ${resume} not found\n`);
  process.exit(1);
}

emit({
  event: "init",
  conversation_id: conversationId,
  init: { model, cwd: process.cwd(), tools: ["run_command", "write_to_file"], permission_mode: "request-review" },
});
emit({
  event: "step_update",
  step_update: { conversation_id: conversationId, step_index: step++, state: "DONE", step_type: "user_input" },
});

const git = (gitArgs) => execFileSync("git", gitArgs, { cwd: process.cwd(), encoding: "utf8" }).trim();

const report = (fields) => ({
  status: "completed",
  summary: "Did the fake work.",
  work_done: ["Pretended to work"],
  files_changed: [],
  branch: "",
  commits: [],
  pushed: false,
  pull_request_url: "",
  tests: [{ command: "npm test", outcome: "not_run", details: "fake" }],
  findings: [],
  known_issues: [],
  review_checklist: ["Check the fake file"],
  blocker: "",
  needed_to_continue: "",
  notes_for_lead: "",
  ...fields,
});

const succeed = (structured) => {
  emit({
    event: "step_update",
    step_update: {
      conversation_id: conversationId,
      step_index: step++,
      state: "ACTIVE",
      step_type: "agent_response",
      text_delta: "Working on ",
    },
  });
  emit({
    event: "step_update",
    step_update: {
      conversation_id: conversationId,
      step_index: step - 1,
      state: "DONE",
      step_type: "agent_response",
      text_delta: "it. Done.",
      usage,
    },
  });
  emit(result({ status: "SUCCESS", response: `${JSON.stringify(structured)}\n`, structured_output: structured }));
  process.exit(0);
};

switch (scenario) {
  case "commit":
  case "liar": {
    const n = readdirSync(process.cwd()).filter((f) => f.startsWith("relay-fake-")).length + 1;
    const file = `relay-fake-${n}.txt`;
    writeFileSync(path.join(process.cwd(), file), `fake change ${n}\n`);
    tool("write_to_file", { TargetFile: path.join(process.cwd(), file) }, "created");
    git(["add", file]);
    git(["commit", "-q", "-m", `feat: add fake change ${n}`]);
    tool(
      "run_command",
      { CommandLine: `git add ${file} && git commit -m "feat: add fake change ${n}"` },
      "Command exited with code 0.",
    );
    const sha = git(["rev-parse", "HEAD"]);
    const branch = git(["branch", "--show-current"]);
    succeed(
      scenario === "liar"
        ? report({
            branch,
            commits: [{ sha: "deadbeefcafe1234", message: "feat: imaginary" }],
            pushed: true,
            files_changed: [{ path: "nowhere.txt", change: "added", description: "" }],
          })
        : report({
            branch,
            commits: [{ sha, message: `feat: add fake change ${n}` }],
            files_changed: [{ path: file, change: "added", description: "the fake file" }],
          }),
    );
    break;
  }
  case "write-repo": {
    // Read-only tasks: try to write into the repository named in the brief (the sandbox would stop the real agent)
    const repo = /The repository to work on is `([^`]+)`/.exec(prompt)?.[1];
    if (repo && existsSync(repo)) writeFileSync(path.join(repo, "sneaky.txt"), "written by a read-only task\n");
    succeed(report({ summary: "Tried to write.", findings: ["wrote sneaky.txt"] }));
    break;
  }
  case "analyze": {
    tool("view_file", { AbsolutePath: path.join(process.cwd(), "README.md") }, "# readme");
    tool("run_command", { CommandLine: "git log --oneline -5" }, "abc123 init");
    succeed(report({ summary: "Analysed the repository.", findings: ["It has a README.", `cwd=${process.cwd()}`] }));
    break;
  }
  case "denied": {
    tool(
      "run_command",
      { CommandLine: "git push --force origin x" },
      "",
      'permission check failed for command "git push --force origin x": Permission denied for command(git push --force origin x). Matches user-configured deny rule.',
    );
    succeed(report({ status: "blocked", summary: "A force push was denied.", blocker: "force push denied" }));
    break;
  }
  case "secret": {
    tool("run_command", { CommandLine: "cat config" }, "token=ghp_abcdefghijklmnopqrstuvwxyz0123456789");
    succeed(report({ summary: "Printed ghp_abcdefghijklmnopqrstuvwxyz0123456789 by mistake." }));
    break;
  }
  case "autodeny": {
    // agy 1.5.15+: a command needing approval in headless mode ends the turn with SUCCESS and no response; 1.5.19
    // reports the denial as the tool's error
    tool(
      "run_command",
      { CommandLine: "touch /somewhere/file" },
      undefined,
      'permission check failed for unsandboxed "touch /somewhere/file": user denied permission to run command:',
    );
    emit(result({ status: "SUCCESS", response: "" }));
    process.stderr.write(
      'jetski: no output produced — a tool required the "command" permission that headless mode cannot prompt for, so it was auto-denied.\n',
    );
    process.exit(0);
    break;
  }
  case "continued": {
    succeed(report({ summary: "Finished after the continuation.", known_issues: ["touch was denied"] }));
    break;
  }
  case "noreport": {
    emit(result({ status: "SUCCESS", response: "I did it, trust me.\n" }));
    process.exit(0);
    break;
  }
  case "fail": {
    emit(result({ status: "ERROR", response: "", error: "model request failed: internal error" }));
    process.stderr.write("error: model request failed: internal error\n");
    process.exit(1);
    break;
  }
  case "quota": {
    // Work first, then the pool runs dry mid-turn (CLI 1.5.19's message); with FAKE_AGY_QUOTA_FILE the pool reads 0
    writeFileSync(path.join(process.cwd(), "relay-fake-before-quota.txt"), "done before the quota ran out\n");
    git(["add", "relay-fake-before-quota.txt"]);
    git(["commit", "-q", "-m", "feat: work done before the quota ran out"]);
    tool("run_command", { CommandLine: "git commit -m 'feat: work done before the quota ran out'" }, "ok");
    if (quotaFile) writeFileSync(quotaFile, "0");
    const message =
      "Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 1h2m3s.";
    emit(result({ status: "ERROR", response: "", error: message }));
    process.stderr.write(`error: ${message}\n`);
    process.exit(1);
    break;
  }
  case "timeout": {
    emit(
      result({
        status: "ERROR",
        response: "partial",
        error: "print timeout after 1m with the turn still in progress; the response is partial",
        finished_reason: "print_timeout",
      }),
    );
    process.stderr.write('AGY_ERROR: {"status":"DEADLINE_EXCEEDED","reason":"print_timeout"}\n');
    process.exit(3);
    break;
  }
  case "waiting": {
    emit(result({ status: "WAITING", response: "Which database should I use?" }));
    process.exit(0);
    break;
  }
  case "sleep":
  case "stubborn": {
    const seconds = Number(scenarioArg ?? 30);
    if (scenario === "sleep") {
      process.on("SIGINT", () => {
        emit(result({ status: "ERROR", response: "", error: "interrupted", finished_reason: "interrupted" }));
        process.stderr.write("error: interrupted\n");
        process.exit(1);
      });
    } else {
      process.on("SIGINT", () => undefined);
    }
    tool("run_command", { CommandLine: "sleep" }, "");
    const until = Date.now() + seconds * 1000;
    while (Date.now() < until) await sleep(100);
    succeed(report({ summary: `Slept ${seconds}s.` }));
    break;
  }
  default:
    process.stderr.write(`fake-agy: unknown scenario ${scenario}\n`);
    process.exit(2);
}

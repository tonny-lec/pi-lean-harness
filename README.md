# pi-lean-harness

Lean AI Slop-resistant Pi coding agent package (`pi install git:...`) tuned for `gpt-6.2-sol (medium)`.

Zero runtime dependencies, no build step (loaded directly by Pi's `jiti` runtime), no install lifecycle scripts, and no external network calls at runtime.

## Design (3-Layer Minimal Harness)

1. **Ultra-thin always-on guidance** ([src/guidance.ts](src/guidance.ts))
   - Appends a static, idempotent `[pi-lean-harness]` block (~80–110 tokens) via `before_agent_start`.
   - Prefers `event.systemPromptOptions.appendSystemPrompt` (coexisting with `forceSystemPrompt` when set), with a `{ systemPrompt }` fallback for older Pi versions.
   - Avoids capability-harming absolute bans: asks for minimal scoped changes, preserving repository conventions and necessary error handling, running relevant checks before claiming completion, and reporting anything unverified.
2. **Deterministic advisory guard** ([src/patch-guard.ts](src/patch-guard.ts))
   - Hooks `tool_result` for successful `edit` calls and parses only added lines in `details.patch` (unified diff).
   - Flags comment-anchored suppression directives (`@ts-ignore`, `@ts-nocheck`, `eslint-disable`, `# noqa`, `# type: ignore`, `//nolint`) while skipping documentation files, removed/unchanged lines, quoted string literals, and prose comments.
   - Preserves all existing `content` blocks and forwards `structuredContent` when present.
3. **On-demand `/deslop` prompt template** ([prompts/deslop.md](prompts/deslop.md))
   - Zero always-on prompt overhead; invoked directly as `/deslop` or `/deslop <scope>`.
   - Inspects staged, unstaged, and untracked changes separately, cleans only task-attributable slop, preserves unrelated user work and staging state, and re-runs relevant verification.

## Install & Usage

From GitHub:

```bash
pi install git:github.com/tonny-lec/pi-lean-harness
```

From a local clone:

```bash
pi install ./
```

In an active Pi session:

- `/reload` to load newly installed or updated resources.
- `/deslop` (or `/deslop src/foo.ts`) to run a scoped cleanup pass.

### Legacy / Restricted Repositories (Outer-Harness Layout)

Normal repositories continue opening `pi` directly inside the dev repo. For 1:1 outer-harness setups (`~/proj-harness/<dev-repo>/`) where AI files cannot be placed inside `<dev-repo>/`:

1. Install `pi-lean-harness` globally (`pi install git:github.com/tonny-lec/pi-lean-harness` or from a local clone `pi install ./`).
2. Start `pi` in the outer harness directory (`~/proj-harness/`), not inside `<dev-repo>/`.
3. Run `/skill:adopt-outer-harness` to inventory/convert existing hooks, install `.pi/extensions/repo-hygiene-guard.ts`, and set up outer `AGENTS.md` / `.work/` conventions.

## Known M1 Limitations

- **Advisory, not enforcement:** `tool_result` feedback prompts reconsideration after an edit; it does not block tool execution or force verification.
- **`edit` patches only:** `write` (which returns no preimage patch in Pi), `bash` heredoc/script edits, custom tools, and external file changes are not inspected in M1.
- **Language-neutral policy, specific signals:** The policy is language-neutral, while the M1 detector intentionally focuses on a small set of high-precision, comment-anchored directives. Lower-precision checks (`.skip(`, empty `catch`/`except`, `#[allow(...)]`) are deferred until justified by live evaluation.
- **Node requirement:** Running the package unit tests directly requires Node.js `>=22.18.0` (native TypeScript type stripping).

## Verification

### Automated Unit & Integration Tests

```bash
npm test
```

Runs `node --test tests/*.test.ts` with zero dependencies: patch hunk parsing, directive precision/negatives, documentation exclusions, idempotent prompt composition, `structuredContent` forwarding, and manifest/frontmatter integrity.

### Pi Live Smoke Test (on a machine with `pi` installed)

1. Run `pi install ./` (and optionally `pi install git:github.com/tonny-lec/pi-lean-harness`) in an isolated Pi configuration.
2. Start a session and verify:
   - `/reload` loads `extensions/lean-harness.ts` and `prompts/deslop.md` without errors.
   - Consecutive turns include exactly one `[pi-lean-harness]` guidance block.
   - Adding a comment-anchored suppression (e.g., `// @ts-ignore`) via `edit` appends one advisory without dropping original tool output.
   - `/deslop` expands properly and leaves unrelated dirty files and staged changes untouched.

### Baseline Comparison Checklist (`gpt-6.2-sol (medium)`)

Compare baseline Pi vs. `pi-lean-harness` on identical clean fixtures with the same Pi version, provider, model, and reasoning setting:

- Task acceptance-test pass rate (watch for any baseline-only successes).
- Unrelated edits or staging-state interference (target: 0).
- False-positive guard warnings and unnecessary rework.
- Accuracy of verification claims, token usage, and latency.

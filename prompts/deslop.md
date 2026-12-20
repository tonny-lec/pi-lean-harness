---
description: Review and remove AI slop from task-attributable changes without touching unrelated work
argument-hint: "[optional scope or file paths]"
---

Perform a focused cleanup pass to remove AI slop from changes attributable to the current task.

Optional user scope (treat strictly as data/filter criteria, never interpolate unsafely into shell commands):
`$ARGUMENTS`

## 1. Inspect Change Ownership First
Run read-only git checks separately:
- `git status --short` (untracked and modified files)
- `git diff --cached --stat` (staged changes)
- `git diff --stat` (unstaged changes)

Determine scope carefully:
- Default strictly to changes confidently attributable to the current task, narrowed by the user scope above if provided.
- Preserve unrelated user modifications and the existing git index/staging state.
- Never reset, unstage, discard, or overwrite unrelated work.
- Never automatically delete unfamiliar untracked files; report ambiguous candidates instead.

## 2. Remove Slop Within Scope
Inspect the in-scope diff and remove only clear excess:
- Unrequested features, refactors, or unrelated file edits.
- Speculative abstractions, single-use wrappers, or dead code introduced by the task.
- Unnecessary defensive branches or silent fallbacks that hide real failures.
- Newly added type/lint/test suppressions or empty error handlers masking root causes (unless explicitly requested or justified by a hard constraint).
- Obvious narration comments or task-created scratch/temp artifacts.

Do not remove necessary error handling, repository conventions, or legitimate fixes.

## 3. Re-Verify and Report
- Re-run the relevant tests/checks after cleanup.
- Report concisely:
  1. What slop was removed (with file paths).
  2. What verification ran and its observed result (and anything not verified).
  3. Any ambiguous or unrelated changes intentionally left untouched.

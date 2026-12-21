# Changelog

## [0.2.0-rc.4] - 2026-12-21

全 24 スキル＋`/deslop` の人間向けガイドと網羅検証テストを追加したプレリリースです（`main` 未マージ）。

### Added
- `docs/skills-guide.md`: 全 24 スキル＋`/deslop` の用途別ルーティング早見表・迷いやすい 5 ペアの使い分け・各スキル 5 行リファレンスカードを追加。
- `tests/lean-harness.test.ts`: `docs/skills-guide.md` の全スキル網羅・見出し重複・起動ラベル・ローカルリンク解決・`/deslop` 記載・旧 `agy` 参照混入を検証する自動テストを追加（計 51 テスト）。

### Changed
- `README.md`: `docs/skills-guide.md` への導線とテスト説明を更新。

## [0.2.0-rc.3] - 2026-12-21

承認疲れを抑えるため、可逆操作の自律実行・不可逆確認の 1 回集約・非対話方針へ整理したプレリリースです（`main` 未マージ）。

### Changed
- `src/guidance.ts`: 可逆操作（調査・編集・検証・作業ブランチコミット等）を先回り確認なしで自律実行し、確認停止を不可逆操作と仕様上の本質的な曖昧さのみ（1 回集約・明示指示済みは再確認しない）に限定する指針を追記。
- `skills/`（`commit-and-pr`, `no-comments`, `adopt-outer-harness`, `figure-it-out`, `take-the-helm`, `holdout-eval`, `reflect`, `arena`, `interrogate`）および `README.md`: 可逆操作の自律実行・不可逆操作の 1 回一括承認・二重確認廃止・対話／カウントダウン付きダイアログ不使用方針を統一。
- `tests/`: ガイダンス自律実行方針、拡張・`src/*.ts`・`repo-hygiene-guard.ts` 雛形の `ui.confirm` / `ui.select` 不使用保証、および `isolate-worktree.mjs cleanup` の fail-closed 回帰テストを追加。

### Fixed
- `scripts/isolate-worktree.mjs`: `cleanup` 実行時に `git status --short` が失敗した場合、クリーン扱いせず `--force` 未指定なら終了するよう fail-closed 化。

## [0.2.0-rc.2] - 2026-12-21

PR #4 の Codex P2 レビュー指摘 3 件に対応したプレリリースです（`main` 未マージ）。

### Fixed
- `scripts/work-record.mjs`: `standard` モードで `holdout-eval record-result` 記録済みの結果を使って `BRIEFED` へ遷移する際、`rec.holdout.result.tree_fingerprint` と現在の `currentFp` を再照合するように修正。
- `src/tool-guard.ts`: `node scripts/work-record.mjs transition --evidence <*.evidence/*.json>`（`--evidence <path>` / `--evidence=<path>`）のみホールドアウトストア直接参照ブロックから除外（シナリオ `.md` や他サブコマンドはブロック維持）。
- `src/tool-guard.ts`: `rg` / `grep` / `egrep` / `fgrep` / `sed` / `awk` の検索パターン・スクリプト引数をファイルオペランドから分離し、`rg -n -e .env src` や `rg -n id_rsa src` の誤ブロックを解消（`-f .env` や実機密ファイル読取はブロック維持）。

## [0.2.0-rc.1] - 2026-12-21

実務 PC での体感確認向けプレリリースです（`main` 未マージ）。

### Added
- 最小ハードブロック `tool_call` ガード（`src/tool-guard.ts`）: 機密ファイル読取/編集（`.env` / SSH 秘密鍵 / `*.pem` 等、テンプレート除外）、`gh`/`glab` トークン露出、`git commit/push --no-verify`・`git commit -n`、生 `git push --force`/`-f`/`--all`/`--mirror`/`+refspec`（`--force-with-lease` は許可）、`rm` の再帰＋強制併用、`.work/*.json` 直接編集（`.work/mr/*.md` は許可）、`agent-holdouts` 直接参照をブロック。
- 完了前コンフリクト停止ゲート（`src/stop-gate.ts`）: `agent_before_settle` で未解決マージコンフリクトマーカー（ドキュメント拡張子除外、単独 `=======` 誤検知回避）を最大 2 回まで差し戻し、`agent_settled` / `session_start` / `session_switch` でリセット。
- ゼロ依存 ESM CLI 群（Node.js `>=22.18.0`、`node_modules` 配下でも動作）: `scripts/work-record.mjs`, `scripts/holdout-eval.mjs`, `scripts/devex-doctor.mjs`, `scripts/isolate-worktree.mjs`, `scripts/lib/repo-state.mjs`。
- Pi 向け 24 スキルを `skills/` に追加し、`package.json` の `pi.skills` に宣言:
  - 自動発火コア 4 スキル: `tdd`, `blast-radius`, `commit-and-pr`（GitHub `gh pr` / GitLab `glab mr` / 到達不可時の `.work/mr/<sanitized-branch>.md` 縮退、マージ後の安全な `<trunk>` fast-forward ルール）, `no-comments`
  - 明示起動 20 スキル（`disable-model-invocation: true`）: `adopt-outer-harness`（PR #3 統合）, `architect`, `arena`, `bootstrap-devex`, `correct`, `create-formal-verification-skill`, `create-verification-skill`, `deep-research`, `figure-it-out`, `holdout-eval`, `incident-postmortem`, `interrogate`, `ketchup`, `no-prose`, `reframe`, `reflect`, `take-the-helm`, `technical-writing`, `why`, `work-record`
- `tests/tool-guard.test.ts`, `tests/stop-gate.test.ts`, `tests/cli-tools.test.ts`, `tests/adopt-outer-harness.test.ts`, および 24 スキル整合検証を `tests/lean-harness.test.ts` に追加。

### Changed
- `src/guidance.ts` の常時ガイダンス、`src/patch-guard.ts` の警告文、`prompts/deslop.md`、`README.md` を日本語に統一し、`README.md` に外側ハーネス構成手順を統合。

### Fixed
- `src/guidance.ts` の `applyLeanGuidance` が `systemPromptOptions` 存在時に遅延評価 getter の `event.systemPrompt` を参照して不要な再構築・例外を起こしていた問題を修正（`tests/guidance.test.ts` に回帰テストを追加）。

## [0.1.0] - 2026-12-21

- 初期 3 層ミニマルハーネスを追加（`before_agent_start` 極薄ガイダンス、`edit` 追加行コメント型抑止ディレクティブ警告、`/deslop` プロンプト）。

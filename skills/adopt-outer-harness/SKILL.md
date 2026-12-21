---
name: adopt-outer-harness
description: 明示指定時のみ起動（自動起動しない）。開発リポジトリを汚染せず外側ハーネスディレクトリ（~/proj-harness/<dev-repo>/）で Pi を運用するための棚卸し・フック変換・ゼロ汚染ガード導入・初期構築を行う。
disable-model-invocation: true
---

# Adopt Outer Harness（外側ハーネス構成への適応・初期構築）

開発リポジトリへ管理者以外の AI 関連ファイル配置が禁じられているレガシー／制限付き案件で、1:1 の外側ハーネスディレクトリ（例: `~/proj-harness/<dev-repo>/`）から Pi を安全に運用するための手順書です。既存のハーネス資産がある場合の移行・適応と、新規外側ハーネスの初期構築の両方に対応します。

## 前提と適用範囲

* **起動ディレクトリ**: 外側ハーネス（`~/proj-harness/`）で `pi` を起動します（通常リポジトリでは本スキルは不要です）。
* **完全ゼロ汚染**: `<dev-repo>/` 内には AI 関連ファイル（`AGENTS.md`, `.pi/`, `.agents/`, `.claude/` 等）、`.work/`、symlink、`.git/info/exclude` 頼みの配置を一切置きません。
* **二層導入**: `pi-lean-harness` 本体はグローバル導入（`pi install git:github.com/tonny-lec/pi-lean-harness` またはローカルクローン `pi install ./`）を基本とし、プロジェクト固有の拡張・フック・スキル・設定だけ外側ハーネスの `.pi/` や `.agents/skills/` へ配置します。
* **コア非変更**: `pi-lean-harness` 自身の通常利用前提（開発リポジトリ直下で `pi` を開く設計）は変更しません。

---

## Phase 1: 現状の棚卸し（推測せず実測）

作業前に以下を実測し、既存資産の有無を把握します。

1. **1:1 構造と開発リポジトリ特定**: カレントディレクトリ（外側ハーネス）配下の `<dev-repo>/.git` を特定する。
2. **外側ハーネスの Git 管理確認**: 外側ハーネス自体が Git 管理されている場合は、`.gitignore` に `<dev-repo>/` と `.work/` が登録されているか確認する。
3. **既存資産の棚卸し**: `AGENTS.md` / `CLAUDE.md`、`docs/`、既存フック・スクリプト・任意ツール設定ファイル（`.pi/`, `.agents/` など）を列挙する。
4. **開発リポジトリ側の既存フック・追跡ファイル確認**:
   * `git -C ./<dev-repo> config --get core.hooksPath`
   * `ls -la ./<dev-repo>/.git/hooks/`
   * `git -C ./<dev-repo> ls-files` で管理者によって既に追跡されている AI 関連ファイルの有無を確認する（該当がある場合のみ Phase 3 の `ALLOWED_TRACKED_PATHS` に反映する）。
5. **新規初期構築ルート**: 既存ハーネス資産がまだない場合は、[outer-harness-blueprints.md](./references/outer-harness-blueprints.md) の推奨ディレクトリ構成（`docs/`, `hooks/`, `.pi/extensions/`, `.work/`）を作成してから Phase 3 へ進みます。

---

## Phase 2: 既存フック・ルールの汎用仕分けと変換

特定ツールの固有形式に依存せず、棚卸しした各資産を [outer-harness-blueprints.md](./references/outer-harness-blueprints.md) の 4 層マトリクスで仕分けます。

1. **Layer 1（グローバル `pi-lean-harness` と重複）**: 最小ガイダンス（`before_agent_start`）、`edit` 追加行のコメント型抑止警告、`/deslop` など、導入済み `pi-lean-harness` が既にカバーしているルール（将来・別途追加される汎用ガード含む）は**重複削除**する。
2. **Layer 2（エージェント非依存の Git / リポジトリ検証）**: `pre-commit` / `pre-push` 等のチェックは外側 `./hooks/` へ配置し、`git -C ./<dev-repo> config --local core.hooksPath ../hooks` で接続する。
   * 切替前に既存の `core.hooksPath` と `.git/hooks/` 配下の**全有効フック**（`pre-commit`, `commit-msg`, `pre-push` 等）を棚卸しする。既存フックを無断上書き・無効化せず、引数・標準入力・終了コードを保持するチェーンラッパー方式を既定とする。チェーン化できない競合がある場合のみ人間に確認する。
3. **Layer 3（プロジェクト固有の Pi 実行時フック）**: 特定パス編集ガード、編集後自動フォーマット/Lint、独自コンテキスト注入などは、`.pi/extensions/*.ts`（`tool_call` / `tool_result` / `before_agent_start` / `agent_before_settle`）へ変換する。
   * Layer 3 拡張では対話確認・カウントダウン付きダイアログ（`ctx.ui.confirm` 等）は使わず、明確な禁止事項の非対話ハードブロック（`{ block: true, reason }`）または編集後チェックに限定する。
4. **Layer 4（非機械判定の判断基準・資料）**: 設計原則やドメイン固有手順のみ `AGENTS.md` / `docs/` / `.agents/skills/` へ整理する。

* 機械強制できる制約を `AGENTS.md` の注意書きだけへ逃がさず、可能な限り Layer 2 または Layer 3 へ配置します。

---

## Phase 3: 開発リポジトリゼロ汚染ガードの設置（必須）

1. [outer-harness-blueprints.md](./references/outer-harness-blueprints.md) の `repo-hygiene-guard.ts` 雛形を `./.pi/extensions/repo-hygiene-guard.ts` へ配置する。
2. `DEV_REPO_DIR` を Phase 1 で特定した `<dev-repo>` の実ディレクトリ名へ設定する。
3. Phase 1 で管理者追跡済みの AI 関連ファイルが見つかった場合のみ、`ALLOWED_TRACKED_PATHS` へその開発リポジトリルート相対パス（POSIX 区切り）を列挙する。該当がなければ空配列のままにする。
4. **信頼境界**: このガードは同一 OS ユーザー環境での誤汚染防止を目的とした軽量機構であり、OS レベルのサンドボックス隔離を提供するものではありません。

---

## Phase 4: 外側 `AGENTS.md` 最小契約とパス連携規約

[outer-harness-blueprints.md](./references/outer-harness-blueprints.md) の最小契約テンプレートを外側 `./AGENTS.md` に整備（既存がある場合は不足項目だけ最小追記）し、以下を固定します。

* **Git 操作・MR 下書き**: Git 操作は `git -C ./<dev-repo>` で実行し、ローカル MR 下書きや作業記録は外側 `./.work/`（例: `./.work/mr/<sanitized-branch>.md`）へ出力する（`<dev-repo>/.git/info/exclude` は編集しない）。
* **プロジェクト固有スキル・補助ラッパー**: 生成物やラッパーは外側 `.agents/skills/` や外側ルートへ配置し、対象コードのみ `./<dev-repo>` を参照する。
* **外部 CLI / スキル併用時**: `--repo` / `--file` オプションを持つ CLI やスキルを併用する場合は、必ず `--repo ./<dev-repo> --file ./.work/<task-id>.json` のように開発リポジトリと外側保存先の両方を明示する。

---

## Phase 5: 引き渡し前の実機スモーク検証（必須）

導入だけで終わらせず、以下を実実行して完了を証明します。

1. `git -C ./<dev-repo> status --short` を確認し、AI 関連ファイル・`.work/`・symlink の新規混入がゼロであること。
2. アクティブセッションで `/reload` を実行し、`.pi/extensions/repo-hygiene-guard.ts` および変換済み `.pi/extensions/*.ts` がエラーなく読み込まれること。
3. ゼロ汚染ガードが `<dev-repo>/AGENTS.md` や `<dev-repo>/.pi/...` への書込をブロックし、外側 `./.work/` や `<dev-repo>/` の通常ソース編集は通すこと。
4. Layer 2 の Git フックを設定した場合は、`git -C ./<dev-repo> config --get core.hooksPath`、実行権限、および最小実行確認を行うこと。
5. 未検証項目（例: 既存フックとのチェーン動作未確認など）があれば明示的に報告すること。

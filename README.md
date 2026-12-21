# pi-lean-harness

AI slop に強い Pi コーディングエージェント向けパッケージ（`pi install git:...`）です。`gemini-plugins` から厳選した最小防壁・軽量 CLI・24 スキルを、単一のゼロ依存パッケージとして統合しています。

* 実行時依存ゼロ、ビルド工程なし（拡張は Pi の `jiti` で直接読込、CLI は Node.js `>=22.18.0` の標準 ESM `.mjs` で `node_modules` 配下からも動作）。
* インストール時のライフサイクルスクリプトなし、実行時の外部ネットワーク呼び出しなし。

## 設計（最小コア＋オンデマンド拡張）

1. **極薄の常時ガイダンス**（[src/guidance.ts](src/guidance.ts)）
   * `before_agent_start` で `[pi-lean-harness]` ブロックを 1 回だけ冪等追記します（`systemPromptOptions.appendSystemPrompt` / `forceSystemPrompt` 優先、旧 Pi 向け `{ systemPrompt }` フォールバック対応）。
   * 絶対禁止で能力を削るのではなく、最小差分・規約維持・抑止ディレクティブ回避・検証実行・未検証項目の明示を求めます。
   * 調査・編集・検証・作業ブランチでのコミット等の可逆操作は先回り確認で止まらず自律実行し、確認は不可逆操作（デフォルトブランチ直操作・PR/MR マージ/クローズ・履歴書換え・未コミット変更破棄・本番破壊等）と本質的な曖昧さのみ（1 回に集約、明示指示済みの操作は再確認しない）に限定します。
2. **最小ハードブロック防壁とパッチアドバイザリ**
   * `tool_call`（[src/tool-guard.ts](src/tool-guard.ts)）: 対話確認・カウントダウン付きダイアログは使わず、明確に危険な操作のみを非対話でハードブロックします。
     * 機密ファイル読取/編集（`.env` / `.env.*` ※`.env.example` 等テンプレートは許可、SSH 秘密鍵、`*.pem`/`*.p12`/`*.pfx`、`~/.aws/credentials` 等）
     * トークン露出コマンド（`gh auth token`, `gh auth status -t/--show-token`, `glab auth status -t/--show-token`, `glab config get token`）
     * 危険な Git / シェル操作（`git commit/push --no-verify`, `git commit -n`, 生 `git push --force`/`-f`/`--all`/`--mirror`/`+refspec` ※`--force-with-lease` は許可、`rm` の再帰＋強制併用 `-rf`/`-r -f`）
     * 作業状態・Holdout の誤操作防止（`.work/*.json` 直接編集禁止 ※`.work/mr/*.md` は許可、`agent-holdouts` 直接参照禁止 ※`scripts/holdout-eval.mjs` 経由は許可）
   * `tool_result`（[src/patch-guard.ts](src/patch-guard.ts)）: 成功した `edit` の追加行だけを解析し、新規追加されたコメント型抑止ディレクティブ（`@ts-ignore`, `@ts-nocheck`, `eslint-disable`, `# noqa`, `# type: ignore`, `//nolint`）を警告します。既存の `content` と `structuredContent` はそのまま保持します。
   * `agent_before_settle`（[src/stop-gate.ts](src/stop-gate.ts)）: 完了前に未解決のマージコンフリクトマーカー（ドキュメント拡張子除外、単独 `=======` は誤検知回避）が残っていれば最大 2 回まで差し戻します。`agent_settled` / `session_start` / `session_switch` でカウンタをリセットします。
3. **オンデマンド `/deslop` プロンプト**（[prompts/deslop.md](prompts/deslop.md)）
   * 常時コンテキスト消費 0。`/deslop` または `/deslop <scope>` で、現在のタスク起因の差分だけを対象に slop を除去し再検証します。
4. **軽量ゼロ依存 ESM CLI 群**（`scripts/*.mjs`）
   * [scripts/work-record.mjs](scripts/work-record.mjs): `.work/<task-id>.json` の排他ロック・アトミック更新・状態遷移・`run-check` 指紋束縛。
   * [scripts/holdout-eval.mjs](scripts/holdout-eval.mjs): ワークスペース外（既定 `~/.local/state/agent-holdouts/<repo-slug>/`、`PI_HOLDOUT_DIR` 可）の受入契約ロック・SHA-256 検証・証拠 JSON 生成。
   * [scripts/devex-doctor.mjs](scripts/devex-doctor.mjs): Day-0 DevEx 監査と決定的ポートスロット計算。
   * [scripts/isolate-worktree.mjs](scripts/isolate-worktree.mjs): 所有権メタデータ（`.pi-isolate-meta.json`）付きの一時 `git worktree` 作成・`pi -p --no-session` 実行（非対応時は単一セッションフォールバック）・安全清掃。
5. **24 スキル（常時コスト極小設計）**
   * **自動発火コア 4 スキル**（起動時は名前＋説明文のみ注入）:
     * `tdd` — 失敗テスト先行のバグ修正手順
     * `blast-radius` — `grep` を越える影響範囲追跡と確信度ラダー実行証明
     * `commit-and-pr` — 検証済み小単位コミット、GitHub（`gh pr`）・GitLab（`glab mr`、セルフホスト含む）・到達不可時のローカル Markdown MR（`.work/mr/<sanitized-branch>.md`）縮退
     * `no-comments` — コメント・抑止ディレクティブの独立監査基準精査と構造修正
   * **明示起動のみ 20 スキル**（`disable-model-invocation: true`、常時コンテキスト消費 0、`/skill:<name>` で呼び出し）:
     * 信頼性・自律検証: `take-the-helm`, `deep-research`, `reflect`, `interrogate`, `figure-it-out`, `work-record`, `holdout-eval`, `arena`
     * 設計・思考・運用: `architect`, `reframe`, `why`, `ketchup`, `technical-writing`, `incident-postmortem`
     * 初期構築・規律: `bootstrap-devex`, `adopt-outer-harness`, `create-verification-skill`, `create-formal-verification-skill`, `no-prose`, `correct`
   * 状況別ルーティング・紛らわしいスキルの使い分け・呼び出し例は [docs/skills-guide.md](docs/skills-guide.md) を参照してください。

## インストールと使い方

GitHub から:

```bash
pi install git:github.com/tonny-lec/pi-lean-harness
```

ローカルクローンから:

```bash
pi install ./
```

アクティブな Pi セッション内:

* `/reload` で新規・更新リソースを読み込む。
* `/deslop`（または `/deslop src/foo.ts`）でスコープ限定クリーンアップを実行する。
* `/skill:<name>` で任意の明示起動スキル（例: `/skill:interrogate`, `/skill:why`, `/skill:ketchup`）を呼び出す。

### レガシー／制限付きリポジトリ（外側ハーネス構成）

通常のリポジトリは従来どおり開発リポジトリ直下で `pi` を起動します。開発リポジトリ内へ AI 関連ファイルを置けない 1:1 外側ハーネス構成（`~/proj-harness/<dev-repo>/`）の場合は以下で導入します:

1. `pi-lean-harness` をグローバル導入する（`pi install git:github.com/tonny-lec/pi-lean-harness` またはローカルクローン `pi install ./`）。
2. `<dev-repo>/` ではなく外側ハーネスディレクトリ（`~/proj-harness/`）で `pi` を起動する。
3. `/skill:adopt-outer-harness` を実行し、既存フックの棚卸し・変換、`.pi/extensions/repo-hygiene-guard.ts` 設置、外側 `AGENTS.md` / `.work/` 規約を整える。

## 既知の制限と信頼境界

* **信頼境界（重要）**: `tool_call` ガード・`work-record.mjs`・`holdout-eval.mjs` は、同一 OS ユーザー環境での**誤操作・誤参照・事故防止**を目的とした軽量機構です。同一権限のシェルを持つ敵対的プロセスに対する OS レベルの機密隔離や独立監査保証は提供しません。
* **`edit` パッチ検査の対象**: `tool_result` の抑止ディレクティブ警告は `edit` の unified diff のみが対象です（`write` や `bash` 経由の書き換えは対象外）。
* **コンフリクト差し戻し上限**: `agent_before_settle` は最大 2 回の再確認で打ち切り、無限ループを防ぎます。
* **Node 要件**: CLI および単体テストの直接実行には Node.js `>=22.18.0` が必要です。

## 検証

### 自動テスト（ユニット / CLI / マニフェスト整合）

```bash
npm test
```

`node --test tests/*.test.ts` をゼロ依存で実行し、ガイダンス冪等性・抑止パッチ検知・`tool_call` ハードブロック・`agent_before_settle` コンフリクト停止・全 4 CLI・`package.json`・全 24 スキルの frontmatter / リンク整合・[docs/skills-guide.md](docs/skills-guide.md) の網羅 / リンク整合・旧 `agy` 参照残存ゼロを検証します。

### Pi 実機スモークテスト（`pi` 導入環境）

1. 隔離した Pi 設定で `pi install ./` を実行する。
2. セッションを起動し以下を確認する:
   * `/reload` で `extensions/lean-harness.ts`・`skills/`・`prompts/deslop.md` がエラーなく読み込まれること。
   * 連続ターンで `[pi-lean-harness]` ガイダンスブロックが 1 回だけ含まれること。
   * `edit` でコメント抑止（例: `// @ts-ignore`）を追加すると、元出力を落とさず日本語警告が 1 件追記されること。
   * `bash` で `rm -rf /tmp/x` や `gh auth token` がブロックされること。
   * `/deslop` が展開され、無関係な変更やステージング状態に触れないこと。
   * `/skill:interrogate` などの明示起動スキルが呼び出せること。

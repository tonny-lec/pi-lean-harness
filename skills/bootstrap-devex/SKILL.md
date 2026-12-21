---
name: bootstrap-devex
description: 明示指定時のみ起動（自動起動しない）。Day-0 DevEx 最小基盤（Tier 0/1/2 入口・4 要素隔離・Lint）を構築証明する。
disable-model-invocation: true
---

# Bootstrap DevEx（Day-0 最小基盤の構築と実機証明）

AI 専用の小手先プロンプトに頼らず、人間にもエージェントにも効く **高速な自動検証・4 要素隔離環境・決定論的規約** の最小 3 点セットを対象リポジトリへ整備します。実装前に `node ../../scripts/devex-doctor.mjs` で現状を実測し、構築後は実コマンドの通過証明を添えて人間へ提示します。

## 1. 現状診断（推測せず実測）

作業を始める前に、まず対象リポジトリで監査を実行して不足を特定します。

```bash
node ../../scripts/devex-doctor.mjs audit --repo . --format text
```

## 2. Day-0 最小 3 点セットの構築

不足している基盤だけを [devex-blueprints.md](./references/devex-blueprints.md) の型に沿って構築します。

1. **3 層検証ループの単一入口（Local == CI）**:
   * **Tier 0（`check-fast`, `< 5 秒`）**: 型検査 + Lint + 純粋ユニットテスト（DB・ネットワーク・実プロセス起動なし）。
   * **Tier 1（`check`, `< 30 秒`）**: インメモリ／一時ファイル SQLite やトランザクションロールバックを用いた境界・契約テスト。
   * **Tier 2（`check-e2e`, `1〜数分`）**: 実アプリ起動 E2E（[create-verification-skill](../create-verification-skill/SKILL.md) 連携）＋ Holdout 評価。
   * ローカルの `just check` / `make check` / `npm run check` と CI ワークフローは**必ず同一コマンド**を叩きます。
2. **4 要素の隔離環境**:
   * **Code**: `git worktree` で作業ツリーを物理分離する。
   * **State**: DB・キャッシュ・アップロード先は `.local-data/<task-id>/` へ閉じ込め、Compose は `COMPOSE_PROJECT_NAME` で名前空間分離する。
   * **Port**: 固定ポートをコードや `compose.yml` に直書きせず環境変数（`APP_PORT`, `DB_PORT`）で受け取り、`node ../../scripts/devex-doctor.mjs ports --task-id <id>` で衝突しないポートを割り当てる。
   * **Setup / Teardown**: `env-init`（隔離 `.env.local` 生成＋DB 初期化）と `env-clean`（PID／Compose プロジェクト単位で安全停止・削除、`killall` 禁止）を 1 コマンド化する。
3. **決定論的規約の強制**:
   * 使用スタックの型検査・Lint 設定を配置し、`.gitignore` へ `.work/`・`.local-data/`・`.env.local` を登録する。
   * 自作チェックや Lint には「違反内容」だけでなく **「代わりに使うべき正規の型・関数・ファイルパス」** を出力させ、自己修正を 1 回で完結させる。

## 3. 実機動作証明（引き渡し前ゲート）

構築しただけで終わらせず、以下をすべて実実行して通過を証明します。

1. `node ../../scripts/work-record.mjs run-check` 経由（または直接実行）で `check-fast` と `check` が終了コード `0` で完了すること。
2. `env-init` → 割り当てポート・データパスの隔離確認 → `env-clean` の 1 往復が副作用を残さず完了すること。
3. `node ../../scripts/devex-doctor.mjs audit --repo . --format json` で `findings` が期待どおり解消していること。

## 4. プロンプト逃げ禁止とチーム移植

* **プロンプト逃げ禁止**: 運用中にエージェントがテスト・環境・境界で詰まったとき、`AGENTS.md` 等へ注意書きを足してはいけません。[correct](../correct/SKILL.md) の階層（アーキテクチャ ＞ 型/Lint/CI ＞ 自動テスト）に従って DevEx 基盤側を構造修正します。
* **ツール非依存の維持**: すべての入口と設定を `justfile`/`Makefile`/`package.json`・`.gitignore`・`.env.example`・CI ワークフローという標準ファイルへ置き、チーム開発へそのまま持ち出せる状態を保ちます。

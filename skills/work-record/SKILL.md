---
name: work-record
description: 複数ステップ・長時間・セッション跨ぎタスクの状態、検証結果、チェックポイントを .work/<task-id>.json（light/standard）へ分離記録し再開する時に使用。
disable-model-invocation: true
---

# Work Record（軽量 Durable Work Record とセッション分離）

チャットセッションをいつでも破棄できる一時プロセスとして扱い、タスクの現在地・骨格制約・検証事実・行き止まりをセッション外の単一 JSON（既定 `.work/<task-id>.json`、Git 管理外）へ分離維持します。

## 1. 絶対ルール（自由編集の禁止）

* `.work/*.json` は `pi-lean-harness` の `tool_call` ガードで直接編集が保護されています。`write` / `edit` やシェル編集で書き換えず、必ず `node ../../scripts/work-record.mjs` 経由で操作してください。
* 事実（Git SHA・ツリー指紋・`run-check` 終了コード・フェーズ遷移・Holdout 判定）はスクリプトが自動記録します。排他ロック＋アトミック書き込みで更新し、`.work/` 配下への書き込みはツリー指紋から除外されます。

## 2. モード選択と状態遷移（`light` / `standard`）

1. **`light` モード（既定・日常の中規模実装・リファクタ・調査向け）**:
   ```text
   FRAMED ──▶ IMPLEMENTING ──▶ BRIEFED ──▶ DONE
     ▲             │              │
     └── 設計見直し（--reason 必須） ◄┘
   ```
   * `IMPLEMENTING -> BRIEFED` には現在ツリー指紋と一致する通過済み `run-check` と `--briefing <summary>` が必須です。
2. **`standard` モード（高リスク案件・Holdout 連携向け）**:
   ```text
   FRAMED ──▶ HOLDOUT_LOCKED ──▶ IMPLEMENTING ──▶ EVALUATING ──▶ BRIEFED ──▶ DONE
     ▲                                │                │
     └────────── 設計見直し（--reason 必須） ◄──────────┘
   ```
   * [holdout-eval](../holdout-eval/SKILL.md) の `lock --work-record` で `HOLDOUT_LOCKED` へ遷移し、`run-check` 通過後に `EVALUATING`、`evaluate` → `record-result`（または `--evidence`）で `BRIEFED` → `DONE` へ進めます。

## 3. 主要コマンドレシピ

スキルディレクトリ相対（またはリポジトリルートの `scripts/work-record.mjs`）で実行します。

```bash
# 1. タスク初期化
node ../../scripts/work-record.mjs init \
  --task-id feat-auth \
  --mode light \
  --repo . \
  --intent "セッション境界でトークン検証を単一パーサへ集約する" \
  --skeleton "TokenValidator のみが JWT を検証する"

# 2. 実装フェーズへ移行
node ../../scripts/work-record.mjs transition --file .work/feat-auth.json --to IMPLEMENTING

# 3. 決定論的チェック実行（終了コードとツリー指紋を自動記録）
node ../../scripts/work-record.mjs run-check --file .work/feat-auth.json -- npm test

# 4. 判断・行き止まり・チェックポイント記録
node ../../scripts/work-record.mjs record-decision --file .work/feat-auth.json \
  --summary "境界パーサを単一入口に統一" --rationale "検証規則の乖離解消のため"
node ../../scripts/work-record.mjs record-deadend --file .work/feat-auth.json \
  --summary "ミドルウェアキャッシュ案を棄却" --reason "失効即時拒否の契約に反した"
node ../../scripts/work-record.mjs checkpoint --file .work/feat-auth.json \
  --summary "失効テスト追加前" --next "tests/auth.test.ts に境界テスト追加"

# 5. 再開スナップショットと整合性検証
node ../../scripts/work-record.mjs snapshot --file .work/feat-auth.json
node ../../scripts/work-record.mjs verify --file .work/feat-auth.json

# 6. 完了遷移（light モード）
node ../../scripts/work-record.mjs transition --file .work/feat-auth.json \
  --to BRIEFED --briefing "全テスト通過・境界統合完了"
node ../../scripts/work-record.mjs transition --file .work/feat-auth.json --to DONE
```

## 4. 限界の明記

* 本 CLI は事故防止と作業再開のためのローカル状態管理ツールであり、エージェントと同一 OS 権限で動くシェルからの悪意ある改竄を完全に防ぐ外部監査基盤ではありません。

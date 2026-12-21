---
name: holdout-eval
description: 実装者の自己採点を防ぐため、Holdout Scenarios をワークスペース外へ読み取り専用ロックし、別セッションで盲検評価する時に使用。
disable-model-invocation: true
---

# Holdout Eval（非公開 Holdout 隔離・軽量盲検評価）

検証を実装者自身の「自己採点」から切り離し、**ワークスペース外（既定 `~/.local/state/agent-holdouts/<repo-slug>/`、`PI_HOLDOUT_DIR` で変更可）にロックした受入契約を、冷えた独立セッションが評価する**軽量ワークフローを `node ../../scripts/holdout-eval.mjs` と [work-record](../work-record/SKILL.md) の連携で運用します。

## 1. 検証 3 層の棲み分け

| レイヤー | 実装者からの可視性 | 目的 | 主な手段 |
| :--- | :--- | :--- | :--- |
| **公開インナーテスト** | 見える | 実装中の高速フィードバック | ユニット・契約テスト・`create-verification-skill` |
| **事前ロック Holdout Scenarios** | ガードで直接参照遮断 | 受入契約の盲検採点 | `holdout-eval`（本スキル） |
| **事後敵対的レビュー** | 実装差分への攻撃 | 想定外の死角・不具合の証明 | [interrogate](../interrogate/SKILL.md) |

## 2. 3 セッション分離ワークフロー

1. **Session 1（起案 → 人間承認 → 隔離ロック）**:
   * Spec/QA 視点で `template` から下書きを起案し、1 回の人間承認後に `lock` を実行してリポジトリ外へ SHA-256・`lock_id`・`0444` で保存する（当該ターンで受入基準がユーザーから明示提示・承認済みの場合は二重確認せずそのまま `lock` する）。作業ツリー上の下書きは削除する。
   * `--work-record` を渡すと [work-record](../work-record/SKILL.md) が `HOLDOUT_LOCKED` へ遷移する。
2. **Session 2（盲検実装）**:
   * 実装セッションは `.work/<task-id>.json` の `snapshot` と公開テストだけを見て実装する（Holdout 本文の直接参照は `tool_call` ガードでブロックされる）。
3. **Session 3（独立盲検評価）**:
   * 冷えた評価セッションが `inspect --mode evaluator` で Holdout を読み、`evaluate` で `head` と `tree_fingerprint` に束縛された証拠 JSON（`0444`）を生成した上で、`record-result` で記録する。
   * ロック済みファイルの改竄やツリー変更後の古い証拠は SHA-256 / `tree_fingerprint` 照合で拒否される。

## 3. 主要コマンドレシピ

```bash
# 1. Holdout 下書きテンプレート生成
node ../../scripts/holdout-eval.mjs template --task-id feat-auth --output /tmp/feat-auth-holdout.md

# 2. 承認後（明示提示済みならそのまま）、リポジトリ外へロックし work-record を HOLDOUT_LOCKED へ同期
node ../../scripts/holdout-eval.mjs lock \
  --draft /tmp/feat-auth-holdout.md \
  --repo . \
  --task-id feat-auth \
  --work-record .work/feat-auth.json

# 3. 整合性検証・メタデータ確認
node ../../scripts/holdout-eval.mjs verify-lock --repo . --task-id feat-auth --work-record .work/feat-auth.json
node ../../scripts/holdout-eval.mjs inspect --repo . --task-id feat-auth --mode metadata

# 4. 評価セッション専用：本文取得・検証実行・証拠記録
node ../../scripts/holdout-eval.mjs inspect --repo . --task-id feat-auth --mode evaluator
node ../../scripts/holdout-eval.mjs evaluate \
  --repo . \
  --task-id feat-auth \
  --verdict pass \
  --summary "全受入シナリオ通過" \
  --command "npm test"
node ../../scripts/holdout-eval.mjs record-result \
  --repo . \
  --task-id feat-auth \
  --evidence <evaluateが出力したevidence_path> \
  --work-record .work/feat-auth.json
```

## 4. 信頼境界の明記（重要）

* 本ツールと `tool_call` ガードは**同一 OS ユーザー環境での事故・誤参照防止**を目的とした軽量機構です。同一権限のシェルを持つ敵対的プロセスに対する機密隔離や暗号学的証明（独立評価ホスト・別 OS ユーザー実行）を保証するものではありません。本番リリースゲート等の強固な保証が必要な場合は、評価者を別実行主体・CI 環境へ分離してください。

---
name: figure-it-out
description: 明示指定時のみ起動（自動起動しない）。大規模・非定型タスクを検証先行ハーネスと仮説ループで計画完遂する。
disable-model-invocation: true
---

# Figure It Out（動的ワークフロー設計と科学的手順ループ）

定型プレイブックに収まらない複雑な変更では、コードを書き始める前に「どう進めれば壊れず証明できるか」という検証可能な手順そのものを設計します。

* 参照原則: [reliability-principles.md](./references/reliability-principles.md)（運用原則 17 項目）
* 定型参照: [playbooks.md](./references/playbooks.md)（バグ修正・機能追加・メトリクス改善・出荷統合・引継ぎの標準型）

## Phase A: Frame（前提と完了述語の確定）

1. **反証可能な完了条件（DoD 述語）**: 終了時に真偽を観測できる具体的なテスト・計測・出力条件を明文化する（**Prove It Works**）。
2. **規模と阻害要因の定量化**: 対象ファイル・モジュール数・想定作業単位数と、コード読解で見つけた既知のブロッカーを把握する。
3. **リスク比例の厳格度**: 不可逆変更・広範囲影響は厳格度を上げ（形式検証や [arena](../arena/SKILL.md) 併用）、可逆な小単位は素早く回す。不可逆境界を含む場合は着手前に人間へ確認ポイント（Framing Checkpoint）を提示する。

## Phase B: Design the Workflow（検証先行の段階設計）

1. **先行する検証ハーネス構築**: 実装変更の前に比較基準（旧挙動のベースラインや回帰ハーネス）を構築・記録し、変更後が「旧値 vs 新値」で読めるようにする。
2. **単位の順序付け**: 最も不確実性が高い未知要素から先頭へ、変更単位は独立して検証可能な最小サイズへ分解する（**Sequence Verifiable Units**）。
3. **一方向ドアのみ並列比較**: 再設計コストが高い構造分岐だけ [arena](../arena/SKILL.md) を使い、手順が明らかな単純反復には過剰設計を入れない。
4. **競合なき並列化**: 独立境界（別ディレクトリ・別モジュール）だけを `node ../../scripts/isolate-worktree.mjs` で隔離し、共有書込みは避ける。

## Phase C: Run the Loop（単位別仮説実験ループ）

各作業単位を 1 つの実験として回します。

1. **仮説の明文化** → **最小変更** → **即座に実物で検証**（全単位を最後にまとめてテストしない）。
2. 期待に届かなければ保持せず巻き戻す。
3. **堂々巡り検知（Attack the Premise）**: 同一の前提を共有する修正が同じ検証ゲートで 2 回連続失敗したら、3 回目の対症修正を書かず一旦停止し、共有前提を 1 文で書き出して反証実験を先行する。
4. 検証結果は **`VERIFIED`** / **`NOT VERIFIED`** / **`INCONCLUSIVE`** のいずれかで正直に判定し、`INCONCLUSIVE` を合格扱いしない。

## Phase D: Audit Trail（意思決定トレイルの維持）

長時間の作業や後から人間が検証するタスクでは、フェーズごとに順次 [work-record](../work-record/SKILL.md)（`record-decision` / `run-check`）で記録し、完了前に `node ../../scripts/work-record.mjs verify --file .work/<task-id>.json` を通します。

## Phase E: Whole-System Verify & Encode（全体検証と構造的定着）

Phase A で定めた完了述語をハーネス単体ではなく**実アプリ・実統合面全体**で確認し、作業中に繰り返した修正・落とし穴は文書への注意書きで終わらせず、テスト・Lint・スクリプトへエンコードします。

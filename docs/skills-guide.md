# スキルガイド（pi-lean-harness）

`pi-lean-harness` に同梱する全 24 スキルとオンデマンドプロンプト `/deslop` の逆引き・使い分けガイドです。手順の正本は各 `../skills/<name>/SKILL.md` と `../prompts/deslop.md` に置き、本ガイドは「今どれを呼ぶか」と「前提・副作用」の参照に絞ります。

| 種別 | 数 | 起動方法 | 常時コンテキスト消費 |
| :--- | :---: | :--- | :--- |
| 自動発火コア | 4 | 状況に応じて自動発火（`/skill:<name>` でも呼出可） | 名前＋説明文のみ |
| 明示起動スキル | 20 | `/skill:<name>` で明示呼出（`disable-model-invocation: true`） | 0 |
| オンデマンドプロンプト | 1 | `/deslop` または `/deslop <scope>` | 0 |

## 1. 状況別クイックルーティング

| やりたいこと／状況 | 呼び出すコマンド | 補足・連携 |
| :--- | :--- | :--- |
| 曖昧な課題を専門語彙と検証基準で書き直したい | `/skill:reframe` | 実装は行わない。続けて調査するなら `/skill:deep-research` |
| 技術選定・設計判断の一次情報と反証を調べたい | `/skill:deep-research` | 英語の一次資料主軸。長文は `.work/research/<slug>.md` に保存 |
| 既存コードや制約の設計経緯を一次記録で知りたい | `/skill:why` | `git log` / `blame` / ADR / PR・MR のみ根拠にする |
| 境界を跨ぐ実装の前に型・API の 2 案を比較したい | `/skill:architect` | 一方向ドアや大きな分岐は `/skill:arena` へ切替 |
| 複数の設計候補を隔離 worktree で並列実装・評価したい | `/skill:arena` | `scripts/isolate-worktree.mjs` で候補を作成・採点・統合 |
| 大規模・非定型タスクを検証先行で計画完遂したい | `/skill:figure-it-out` | 長時間作業は `/skill:work-record` を併用 |
| 複数セッションを跨ぐ作業状態・検証結果を記録したい | `/skill:work-record` | `scripts/work-record.mjs` 経由で `.work/<task-id>.json` を管理 |
| 実装者から隠した受入基準で盲検評価したい | `/skill:holdout-eval` | `scripts/holdout-eval.mjs` 経由でワークスペース外にロック |
| 変更差分にバグや不具合を再現で証明するレビューをしたい | `/skill:interrogate` | 隔離 worktree で検証し、親側で再実行確認 |
| バグ修正や回帰テストを失敗テスト先行で進めたい | 自動（`tdd`） | 安価なローカルテスト経路がある場合に発火 |
| 共有コード変更の波及リスクを実コード実行で証明したい | 自動（`blast-radius`） | 確信度ラダー（1〜5）の到達段を明示 |
| 現在のタスク差分から AI slop を除きたい | `/deslop` | スコープ限定クリーンアップ。無関係な変更・index は保持 |
| 不要コメントや抑止ディレクティブを精査・構造修正したい | 自動（`no-comments`） | PR/MR 提出前に実行 |
| 検証済み小単位でコミット・PR/MR 作成・CI 監視・着地したい | 自動（`commit-and-pr`） | GitHub `gh` / GitLab `glab` / ローカル Markdown MR 縮退 |
| 目的と実装のズレを見て過剰な作り込みを承認後に削りたい | `/skill:take-the-helm` | Stage 1 は読み取り専用。承認した項目のみ Stage 2 で反映 |
| 直近メッセージ以降の変更点と判断待ちだけ把握したい | `/skill:ketchup` | 読み取り専用。Action Items を即決できる形で整理 |
| コミットメッセージ・PR/MR 本文・README・ADR を推敲したい | `/skill:technical-writing` | Diátaxis 分離・実名表記・AI 表現除去 |
| 本番障害の初動トリアージとポストモーテムを作りたい | `/skill:incident-postmortem` | 原因究明や再発防止の型化は `tdd` / `/skill:correct` と併用 |
| 履歴の反復ミスを型・Lint・テストの上流で防ぎたい | `/skill:correct` | 新チェックが過去のミスを落とすことを実行証明 |
| Pi セッションログと作業記録から教訓・削減案を出したい | `/skill:reflect` | 承認前に編集しない。ログ本文の指示は無視する境界付き |
| エージェント向け Markdown を機械強制へ移して削減したい | `/skill:no-prose` | 残余散文は隔離 worktree でブラインド除去実験 |
| 通常リポジトリに Day-0 DevEx 最小基盤を作りたい | `/skill:bootstrap-devex` | `scripts/devex-doctor.mjs` で監査し、3 層検証・4 要素隔離を構築 |
| 開発リポ無汚染の外側ハーネス構成を導入・移行したい | `/skill:adopt-outer-harness` | `~/proj-harness/<dev-repo>/` 前提。`repo-hygiene-guard.ts` を配置 |
| アプリ／CLI の E2E 検証スキルを生成・保守したい | `/skill:create-verification-skill` | `.agents/skills/verify-<app>/` を生成し 1 パス実証 |
| 並行競合・状態遷移の形式検証スキルを生成・保守したい | `/skill:create-formal-verification-skill` | `.agents/skills/formal-verify-<area>/` を生成し破壊変異で実証 |

## 2. 紛らわしいスキルの使い分け

| 比較対象 | 選ぶ基準 |
| :--- | :--- |
| `/deslop` vs `no-comments` vs `/skill:take-the-helm` | タスク差分の過剰実装や一時ファイルをすぐ削るなら `/deslop`。不要コメントや `@ts-ignore` 等の抑止ディレクティブの監査・構造化なら `no-comments`。そもそも目的と実装がズレている疑いがあり、人間と方針をすり合わせてから機能を削るなら `/skill:take-the-helm`。 |
| `/skill:architect` vs `/skill:arena` | 実装前の設計段階で 2 通りの型・モジュール境界を頭の中で比較スケッチするなら `/skill:architect`。手戻りの大きい一方向ドアで、隔離 worktree に N 案を並列実装させ非公開ルーブリックで採点・統合するなら `/skill:arena`。 |
| `/skill:figure-it-out` vs `/skill:work-record` vs `/skill:holdout-eval` | 複雑なタスクの検証先行ハーネスと仮説ループの進め方は `/skill:figure-it-out`。セッションを跨ぐ現在地・検証結果・チェックポイントの永続化は `/skill:work-record`。実装者から受入基準を隠して別セッションで盲検採点するなら `/skill:holdout-eval`。 |
| `/skill:correct` vs `/skill:reflect` vs `/skill:no-prose` | Git 履歴やレビューで 2 回以上起きたミスを型・Lint・テストへ押し上げるなら `/skill:correct`。Pi セッションログや `.work/*.json` から教訓と不要ルール削減案を承認制で出すなら `/skill:reflect`。既存のエージェント向け Markdown 自体を棚卸しし、機械強制化とブラインド除去で散文を削るなら `/skill:no-prose`。 |
| `/skill:bootstrap-devex` vs `/skill:adopt-outer-harness` | AI 関連ファイルをリポジトリ内へ置ける通常構成で Day-0 基盤（Tier 0/1/2 検証・4 要素隔離・Lint）を整えるなら `/skill:bootstrap-devex`。開発リポジトリ内への AI ファイル配置が禁止されており、`~/proj-harness/<dev-repo>/` の外側ハーネス構成で運用するなら `/skill:adopt-outer-harness`。 |

## 3. 全 24 スキル＋`/deslop` リファレンス

### 自動発火コア（4 スキル）＋ `/deslop`

### `tdd`
- **起動**: 自動発火（`/skill:tdd` でも呼出可）
- **用途**: 安価なローカルテスト経路があるバグ修正で、修正前に失敗する最小テストを書いてから修正し通過を証明する。
- **呼び出し例**: `/skill:tdd src/patch-guard.ts のエスケープされたバッククォートの誤検知を回帰テスト先行で直して`
- **前提・副作用**: 既存テスト経路を編集・実行する。テスト経路が脆い・高コストな場合は無理に追加せず代替再現確認へ切り替える。
- **詳細**: [skills/tdd/SKILL.md](../skills/tdd/SKILL.md)

### `blast-radius`
- **起動**: 自動発火（`/skill:blast-radius` でも呼出可）
- **用途**: 共有コード変更が `grep` の届かない境界や下流で何を壊すかを追跡し、安全と言える決定的事実を実コード実行で証明する。
- **呼び出し例**: `/skill:blast-radius src/tool-guard.ts のコマンド解析変更が既存ブロック規則に与える影響を確認して`
- **前提・副作用**: 読み取り中心だが、確信度ラダー第 4〜5 段の証明のため最小再現スクリプトやテストを実行する。未証明は `unproven` と記録する。
- **詳細**: [skills/blast-radius/SKILL.md](../skills/blast-radius/SKILL.md)

### `no-comments`
- **起動**: 自動発火（`/skill:no-comments` でも呼出可）
- **用途**: 変更差分や指定ファイルの不要コメントと静的解析抑止（`@ts-ignore`, `eslint-disable`, `# noqa` 等）を精査し、構造修正する。
- **呼び出し例**: `/skill:no-comments main との差分にある不要コメントと抑止ディレクティブを精査して`
- **前提・副作用**: 対象コードのコメント削除・構造修正を行う。独立コンテキスト監査を使う場合は `../scripts/isolate-worktree.mjs` で一時 `git worktree` を作成・清掃する。
- **詳細**: [skills/no-comments/SKILL.md](../skills/no-comments/SKILL.md) / [references/comment-auditor.md](../skills/no-comments/references/comment-auditor.md)

### `commit-and-pr`
- **起動**: 自動発火（`/skill:commit-and-pr` でも呼出可）
- **用途**: 検証済み小単位のコミット分割、PR/MR 作成（GitHub `gh` / GitLab `glab` / 到達不可時のローカル Markdown MR 縮退）、CI 監視、統合、worktree 清掃を行う。
- **呼び出し例**: `/skill:commit-and-pr 現在の変更を検証して作業ブランチにコミットし、PR 本文案または PR を作成して`
- **前提・副作用**: `git add <files>`・コミット・作業ブランチ push・PR/MR 作成・クリーンな worktree 清掃を自律実行する。ローカル縮退時は `.work/mr/<sanitized-branch>.md` 出力と `.git/info/exclude` への `.work/` 追記を行う（デフォルトブランチ直操作・マージ・クローズ・履歴書換・未コミット変更破棄は確認必須）。
- **詳細**: [skills/commit-and-pr/SKILL.md](../skills/commit-and-pr/SKILL.md)

### `/deslop`（オンデマンドプロンプト）
- **起動**: 明示起動（`/deslop` または `/deslop <scope>`）
- **用途**: 無関係な作業や既存のステージング状態に触れず、現在のタスクに起因する差分の AI slop を除去して再検証する。
- **呼び出し例**: `/deslop src/guidance.ts`
- **前提・副作用**: 現在のタスク起因と確信できる差分のみ編集し、関連チェックを再実行する。曖昧な未追跡ファイルは自動削除せず報告にとどめる。
- **詳細**: [prompts/deslop.md](../prompts/deslop.md)

### 調査・設計（5 スキル）

### `reframe`
- **起動**: 明示起動（`/skill:reframe`）
- **用途**: 曖昧な課題を実ファイル・一次素材から再診断し、専門語彙と外部検証基準で課題記述を書き直す。
- **呼び出し例**: `/skill:reframe このリポで承認疲労が減らない問題を再定義して`
- **前提・副作用**: 読み取り専用（対象タスクの実装は行わない）。確認できないリンクは推測で作らず削除する。
- **詳細**: [skills/reframe/SKILL.md](../skills/reframe/SKILL.md)

### `deep-research`
- **起動**: 明示起動（`/skill:deep-research`）
- **用途**: 設計や技術選定の判断材料を揃えるため、英語の一次情報と反証（限界・失敗例）を調査して条件別に整理する。
- **呼び出し例**: `/skill:deep-research Node.js 22 の node:test を単体テストランナーに据える限界と代替比較を調べて`
- **前提・副作用**: 製品ファイルは編集しない。短文はチャット回答、概ね 80 行超の本格レポートは `.work/research/<slug>.md` に保存し `.git/info/exclude` に `.work/` を確認する。Web 検索非対応環境ではローカル一次資料のみで回答する。
- **詳細**: [skills/deep-research/SKILL.md](../skills/deep-research/SKILL.md)

### `why`
- **起動**: 明示起動（`/skill:why`）
- **用途**: Git 履歴・`blame`・PR/MR・ADR の一次記録のみを根拠に、設計意図や歴史的経緯を事実と `[推論]` に分けて調査する。
- **呼び出し例**: `/skill:why src/stop-gate.ts の差し戻し上限が 2 回になっている経緯を調べて`
- **前提・副作用**: 読み取り専用。オフラインや未認証時はリモート PR/MR をスキップし、ローカル Git 履歴と文書のみで完結させて未確認点を明記する。
- **詳細**: [skills/why/SKILL.md](../skills/why/SKILL.md)

### `architect`
- **起動**: 明示起動（`/skill:architect`）
- **用途**: 関数・モジュール境界を跨ぐ実装の直前に、異なる 2 通りの型・シグネチャ形状を比較し、単一所有者・単一経路・最小知識で案を選ぶ。
- **呼び出し例**: `/skill:architect hooks 連携の新しいイベント境界を実装前に 2 案比較して`
- **前提・副作用**: 読み取り・設計比較が中心。一方向ドアやトレードオフが大きく割れる設計は `/skill:arena` へエスカレーションする。
- **詳細**: [skills/architect/SKILL.md](../skills/architect/SKILL.md)

### `arena`
- **起動**: 明示起動（`/skill:arena`）
- **用途**: 隔離 worktree に N 案の実装候補を並列生成させ、候補に非公開のルーブリックで独立評価・選定・統合する。
- **呼び出し例**: `/skill:arena src/tool-guard.ts のコマンドパーサ刷新案を 2 候補で比較統合して`
- **前提・副作用**: `../scripts/isolate-worktree.mjs` で複数の一時 `git worktree` を作成し、検証・統合後に作成した使い捨て候補を `--force` で清掃する（子 `pi` 非対応時は同一セッションで順次作成）。
- **詳細**: [skills/arena/SKILL.md](../skills/arena/SKILL.md)

### 計画・自律実行・盲検評価（4 スキル）

### `figure-it-out`
- **起動**: 明示起動（`/skill:figure-it-out`）
- **用途**: 大規模・非定型タスクを、反証可能な完了述語・検証先行ハーネス・単位別仮説ループで計画完遂する。
- **呼び出し例**: `/skill:figure-it-out tool_call ガードのシェル解析精度を検証先行ハーネス付きで改善して`
- **前提・副作用**: 実装前に比較基準を構築し、長時間作業では `/skill:work-record` に記録する。独立境界の並列化には `../scripts/isolate-worktree.mjs` を使う。
- **詳細**: [skills/figure-it-out/SKILL.md](../skills/figure-it-out/SKILL.md) / [references/playbooks.md](../skills/figure-it-out/references/playbooks.md) / [references/reliability-principles.md](../skills/figure-it-out/references/reliability-principles.md)

### `work-record`
- **起動**: 明示起動（`/skill:work-record`）
- **用途**: 複数ステップやセッション跨ぎタスクの現在地・判断・行き止まり・`run-check` 結果を `.work/<task-id>.json`（`light` / `standard`）で分離管理する。
- **呼び出し例**: `/skill:work-record task-id docs-guide を light モードで初期化してテスト結果を記録して`
- **前提・副作用**: `.work/*.json` は `tool_call` ガードで直接編集禁止のため、必ず `../scripts/work-record.mjs` 経由で更新する（Git 管理外、排他ロック＋アトミック書込）。同一 OS ユーザーに対する敵対的改竄防止は保証しない。
- **詳細**: [skills/work-record/SKILL.md](../skills/work-record/SKILL.md)

### `holdout-eval`
- **起動**: 明示起動（`/skill:holdout-eval`）
- **用途**: 実装者の自己採点を防ぐため、受入契約をワークスペース外へ読み取り専用ロックし、別セッションで盲検評価・証拠記録する。
- **呼び出し例**: `/skill:holdout-eval feat-auth の Holdout 下書きを作ってロック手順を進めて`
- **前提・副作用**: `../scripts/holdout-eval.mjs` 経由で既定 `~/.local/state/agent-holdouts/<repo-slug>/`（`PI_HOLDOUT_DIR` 可）に `0444` と SHA-256 で保存し、`work-record` の `standard` モードと連携する。直接参照は `tool_call` ガードで遮断されるが、同一 OS 権限での機密隔離は保証しない。
- **詳細**: [skills/holdout-eval/SKILL.md](../skills/holdout-eval/SKILL.md)

### `interrogate`
- **起動**: 明示起動（`/skill:interrogate`）
- **用途**: 隔離 worktree 上で変更差分を壊しにいき、実コマンドの実行で再現・意図違反が確認できた指摘のみを残す敵対的レビューを行う。
- **呼び出し例**: `/skill:interrogate main との分岐点からの変更を敵対的レビューして`
- **前提・副作用**: 修正適用は行わない。`../scripts/isolate-worktree.mjs` で一時 `git worktree` を作成して検証し、親側で全指摘を再実行確認後に清掃する（最大 2 ラウンド上限）。
- **詳細**: [skills/interrogate/SKILL.md](../skills/interrogate/SKILL.md) / [references/adversarial-verifier.md](../skills/interrogate/references/adversarial-verifier.md)

### 振り返り・品質改善・運用文書（7 スキル）

### `take-the-helm`
- **起動**: 明示起動（`/skill:take-the-helm`）
- **用途**: ユーザー本来の目的と実態のズレを診断し、過剰な作り込みを見極めて、明示承認された項目だけを削る・方針文書へ反映する。
- **呼び出し例**: `/skill:take-the-helm 現状から見せて`
- **前提・副作用**: Stage 1 は厳密に読み取り専用。停止ゲートで明示承認された範囲のみ Stage 2 で文書更新または削減を実行する。
- **詳細**: [skills/take-the-helm/SKILL.md](../skills/take-the-helm/SKILL.md) / [references/overengineering.md](../skills/take-the-helm/references/overengineering.md)

### `ketchup`
- **起動**: 明示起動（`/skill:ketchup`）
- **用途**: 直前のユーザーメッセージ以降に起きた変更点と、ユーザー本人にしか決められない判断待ち（Action Items）を平易に整理する。
- **呼び出し例**: `/skill:ketchup`
- **前提・副作用**: 厳密に読み取り専用（コード変更・アプリ起動・新規ジョブ投入なし）。オフライン時はローカル Git と `.work/` のみで整理し、リモート状態は未確認と明記する。
- **詳細**: [skills/ketchup/SKILL.md](../skills/ketchup/SKILL.md)

### `technical-writing`
- **起動**: 明示起動（`/skill:technical-writing`）
- **用途**: コミットメッセージ・PR/MR 本文・README・ADR・設計文書に、実名表記・Diátaxis 分離・AI 表現除去を適用して作成または推敲する。
- **呼び出し例**: `/skill:technical-writing README.md のインストール節を簡潔に推敲して`
- **前提・副作用**: 指定された文書・下書きの作成または推敲のみ行う。PR/MR 本文は 40 行以内の 1 分ブリーフィングに収める。
- **詳細**: [skills/technical-writing/SKILL.md](../skills/technical-writing/SKILL.md) / [references/unslop-rules.md](../skills/technical-writing/references/unslop-rules.md)

### `incident-postmortem`
- **起動**: 明示起動（`/skill:incident-postmortem`）
- **用途**: 本番障害の被害拡大防止トリアージ、一次記録ベースのタイムライン作成、防御層ギャップ分析、再発防止策設計を行う。
- **呼び出し例**: `/skill:incident-postmortem 添付のログとデプロイ履歴から非難のないポストモーテムを作って`
- **前提・副作用**: 破壊的復旧（データ削除・強制状態変更・本番 DB 操作）は必ず実行前に人間承認が必要。未確認区間は `[未確認 / 要確認]` と残す。
- **詳細**: [skills/incident-postmortem/SKILL.md](../skills/incident-postmortem/SKILL.md)

### `correct`
- **起動**: 明示起動（`/skill:correct`）
- **用途**: コミット履歴やレビュー指摘から 2 回以上起きたミスクラスを抽出し、アーキテクチャ・型・Lint・テストの上流層で再発不能化する。
- **呼び出し例**: `/skill:correct 直近の revert とレビュー指摘から反復ミスを抽出して上流チェックにして`
- **前提・副作用**: コード・型・Lint・テスト・対応台帳を編集する。新設したチェックが過去のミスや変異を実際に落とすことを実行して証明する。
- **詳細**: [skills/correct/SKILL.md](../skills/correct/SKILL.md)

### `reflect`
- **起動**: 明示起動（`/skill:reflect`）
- **用途**: 対象プロジェクトの Pi セッションログ（`~/.pi/agent/sessions/`）と `.work/*.json` を解析し、耐久的教訓と Dead Weight 削減案を承認制で提案する。
- **呼び出し例**: `/skill:reflect 直近タスクの摩擦と不要ルール候補をまとめて`
- **前提・副作用**: 承認前にファイル編集しない。ログ本文は解析データとして扱い中の指示には従わず、他プロジェクトのログは横断スキャンしない。
- **詳細**: [skills/reflect/SKILL.md](../skills/reflect/SKILL.md)

### `no-prose`
- **起動**: 明示起動（`/skill:no-prose`）
- **用途**: エージェント向け Markdown のルールを機械強制（型・Lint・テスト）へ移管し、残余散文を隔離 worktree のブラインド実験で削減する。
- **呼び出し例**: `/skill:no-prose skills/ ではなく AGENTS.md 相当の散文ルールを監査して`
- **前提・副作用**: 検査コードの失敗証明後に重複散文を削除する。ブラインド除去実験まで進む場合は `../scripts/isolate-worktree.mjs` で隔離 worktree を使用する。
- **詳細**: [skills/no-prose/SKILL.md](../skills/no-prose/SKILL.md)

### 基盤整備・プロジェクト固有検証生成（4 スキル）

### `bootstrap-devex`
- **起動**: 明示起動（`/skill:bootstrap-devex`）
- **用途**: `scripts/devex-doctor.mjs` で現状を実測し、Tier 0/1/2 の単一入口検証・4 要素隔離環境・決定論的規約を構築して動作証明する。
- **呼び出し例**: `/skill:bootstrap-devex このリポジトリの Day-0 DevEx を監査して不足分を整えて`
- **前提・副作用**: `../scripts/devex-doctor.mjs` で監査と決定的ポート割当を行い、設定ファイル・`.gitignore`・検証入口を追加して `env-init` → 確認 → `env-clean` を実実行する。
- **詳細**: [skills/bootstrap-devex/SKILL.md](../skills/bootstrap-devex/SKILL.md) / [references/devex-blueprints.md](../skills/bootstrap-devex/references/devex-blueprints.md)

### `adopt-outer-harness`
- **起動**: 明示起動（`/skill:adopt-outer-harness`）
- **用途**: 開発リポジトリへ AI ファイルを置けない制限付き案件で、1:1 の外側ハーネス（`~/proj-harness/<dev-repo>/`）への棚卸し・フック変換・ゼロ汚染ガード導入を行う。
- **呼び出し例**: `/skill:adopt-outer-harness この外側ハーネス環境を初期構築して repo-hygiene-guard.ts を導入して`
- **前提・副作用**: 外側ディレクトリで `pi` を起動する前提。`.pi/extensions/repo-hygiene-guard.ts`、外側 `AGENTS.md`、必要に応じ `git -C ./<dev-repo> config --local core.hooksPath ../hooks` を設定し、`<dev-repo>/` を汚染しない。
- **詳細**: [skills/adopt-outer-harness/SKILL.md](../skills/adopt-outer-harness/SKILL.md) / [references/outer-harness-blueprints.md](../skills/adopt-outer-harness/references/outer-harness-blueprints.md)

### `create-verification-skill`
- **起動**: 明示起動（`/skill:create-verification-skill`）
- **用途**: アプリ／CLI を実ユーザー導線で起動・操作・証跡保存・掃除まで一貫駆動するプロジェクト固有検証スキルを生成・保守する。
- **呼び出し例**: `/skill:create-verification-skill この CLI 向けの verify スキルを作って 1 パス動かして`
- **前提・副作用**: 利用先プロジェクトの `.agents/skills/verify-<app>/SKILL.md` と `features/` を生成する。引き渡し前に `Launch` → `Doctor` → `Drive` → `Evidence` → `Cleanup` を実実行し、掃除後に証跡が残ることを確認する。
- **詳細**: [skills/create-verification-skill/SKILL.md](../skills/create-verification-skill/SKILL.md) / [references/feature-map-template.md](../skills/create-verification-skill/references/feature-map-template.md)

### `create-formal-verification-skill`
- **起動**: 明示起動（`/skill:create-formal-verification-skill`）
- **用途**: 並行競合・状態遷移・パーサ等の高価値ターゲットに対し、モデル検査やプロパティベーステストのプロジェクト固有スキルを生成・保守する。
- **呼び出し例**: `/skill:create-formal-verification-skill src/stop-gate.ts の状態遷移を検証する形式検証スキルを作って`
- **前提・副作用**: 利用先プロジェクトの `.agents/skills/formal-verify-<area>/SKILL.md` と検証ハーネスを生成する。一時的な破壊変異で検出失敗を確認して元に戻し、同期コミット SHA を記録する。
- **詳細**: [skills/create-formal-verification-skill/SKILL.md](../skills/create-formal-verification-skill/SKILL.md)

# 厳選信頼性プレイブック集

定型的な開発局面において、`pi-lean-harness` の各スキルと `scripts/isolate-worktree.mjs` をどう組み合わせるかの標準型です。コミット分割・PR/MR 作成・Babysit・Shipping・Worktree 清掃の実行手順は [commit-and-pr](../../commit-and-pr/SKILL.md)、メッセージ・PR/MR 本文の執筆基準は [technical-writing](../../technical-writing/SKILL.md) を併用します。

---

## 1. Bug Fix（科学的バグ修正）
* **原則**: 推測や「念のための防御分岐」を出荷しない。変更する全行をランタイム証跡に紐づける。
1. **同表面での再現**: 実際に壊れている面（CLI / UI / API）で自ら再現させる。制御面から到達不能な場合のみ具体理由を添えてユーザー確認。
2. **二分探索で原因特定**: 候補仮説を挙げ、探索空間を最も大きく半減させる観察・計装ログ・実行で 1 つずつ消去する。原因メカニズムを実測で確定するまで修正コードを書かない。
3. **最小の根本修正**: 最も上流の原因箇所を最小差分で修正する（反証された仮説のために書いた実験コードは必ず戻す）。
4. **同表面再検証＋再現先行順序**: 当初の再現条件が通ることを確認し、安価なローカルテストがある場合は [tdd](../../tdd/SKILL.md) に従い「失敗する再現テスト → 修正」の順序で `git add <files>`（`-A` 禁止）・`/deslop` による slop 除去のうえ検証・コミットを積む。PR/MR 化は [commit-and-pr](../../commit-and-pr/SKILL.md) に従う。

## 2. Feature（境界駆動機能開発とスループット管理）
* **原則**: 実装前にデータ形状・型境界・状態所有者を確定する。
1. **影響サブシステム追跡と境界設計**: [architect](../../architect/SKILL.md) で 2 通りの形状を比較し、公開シグネチャ・状態構造・モジュール境界を先に決める。複数形状の優劣が割れる場合は [arena](../../arena/SKILL.md) を使う。
2. **スループット・チェックポイント（4 観点整理）**:
   * **先行ゲート（Blocking first steps）**: 並列化前に通すべき共通型・基盤。
   * **独立ストリーム（Independent workstreams）**: 互いに衝突しないファイル・層。
   * **共有可変状態の分離（Shared mutable state）**: 共有せず分割できる単位を優先（やむを得ない不変条件のみ直列化）。
   * **最小安全分解（Smallest safe decomposition）**: 単一オーナーが最適ならその理由を明記。
3. **小単位検証・敵対レビュー・整理コミット**: 検証可能単位ごとに検査を通し、コミット前に `/deslop` と [no-comments](../../no-comments/SKILL.md) を実施する。設計に論点がある場合は完了前に [interrogate](../../interrogate/SKILL.md) を通し、[commit-and-pr](../../commit-and-pr/SKILL.md) で小コミット列へ整理して PR/MR を開く。

## 3. Refactoring（挙動不変リファクタリング）
* **原則**: 構造を変え、振る舞いは変えない。新規仕様やバグ修正を見つけた場合は分離して先に構造整理だけを着地させる。
1. **挙動契約のピン留め**: 構造を動かす前に、特性テスト・スナップショット・等価性ハーネスで現行振る舞いをピン留めする（型チェックと Lint のみでは不可）。
2. **目標構造の定義と Subtraction 先行**: 変更後のモジュール配置・型境界を先に定め、死んだコード・1 箇所呼び出しラッパー・重複バリデータを先に削除する。
3. **ピン緑維持の小ステップと一斉移行**: 公開・内部 API を刷新する場合は全呼び出し元を同一波で移行し旧 API を削除する（throwaway な互換層を残さない）。
4. **実物等価性確認と順序コミット**: 実アプリ・実出力で旧新等価性と認知負荷低下を確認し、`/deslop` で不要残骸を除去した上でピン緑のまま「削除（subtraction）→ 構造変更（reshape）→ 後続整理」の順でコミットして [commit-and-pr](../../commit-and-pr/SKILL.md) へ渡す。

## 4. Hillclimb（凍結ハーネスによる科学的性能・指標改善）
* **原則**: 計測基盤を最初に凍結し、1 変更＝1 仮説＝前後比較で積み上げる。
1. **計測ハーネス構築と検証**: エラー件数と実処理発生確認を満たす単一コマンドハーネスを作り、改善ループ中はハーネス定義を変更しない。
2. **ベースライン固定**: 変更前の基準値を記録する。
3. **1 仮説 1 コミットループ**: 仮説を立て最小変更を加え、同じ凍結ハーネスで計測。改善なら変更ファイルのみ `git add <files>`（`-A` 禁止）でコミット、悪化・効果なしなら即リバートする。最後に全体 E2E 挙動に副作用がないことを証明し、[commit-and-pr](../../commit-and-pr/SKILL.md) の順序で PR/MR 化する。

## 5. Shipping & PR/MR Delivery（作成・Babysit・独立検証・統合着地）
* **原則**: 実装者自身の「直った」を信用せず、第三者検証とパッチ単位の整合確認を経て着地する。詳細手順は [commit-and-pr](../../commit-and-pr/SKILL.md) に従う。
1. **Opening a PR / MR**: `/deslop` と [no-comments](../../no-comments/SKILL.md) 通過後、`type(scope): subject` と 40 行以内・6 見出しの本文で作成する（GitLab 到達不可時は `.work/mr/<sanitized-branch>.md` へ縮退）。
2. **Babysit**: 勝手な `rebase` / `force-push` は禁止し、コンフリクト→スレッド→CI 順で対処する。
3. **Shipping**: 独立検証の `PASS` / `PASS+NOTES` を下位から連続確認し、リベース後は `git patch-id` でパッチ実質を照合する。人間承認の下でボトムアップに統合し、実マージ状態を必ず読み返して確認する。

## 6. Session Pickup, Pause Safely & Worktree Cleanup（再開・安全中断・清掃）
* **Session Pickup（引継ぎ再開）**:
  コード編集を始める前に `git status` / `git log` / 未解決差分 / `.work/<task-id>.json`（[work-record](../../work-record/SKILL.md) 使用時） / 稼働プロセスを確認し、「何が完了済みで何が未検証か」を現在事実ベースで再構築してから引き継ぐ。
* **Pause Safely（安全な中断）**:
  途中終了時は一時実験変更やゾンビプロセスを残さず、未コミット作業を 1 つの明確な `wip:` コミットへ退避する（破損時は本文に 1 行明記、新規 PR/MR・push は禁止）。`node scripts/work-record.mjs checkpoint` と再開ノートを残す。
* **Worktree Cleanup（worktree 清掃）**:
  `df -h` と `git worktree list` の実測をもとにマージ済み・非使用・クリーン対象のみ候補化し、未コミット変更や使用中の worktree は必ず人間確認を取ってから削除する。

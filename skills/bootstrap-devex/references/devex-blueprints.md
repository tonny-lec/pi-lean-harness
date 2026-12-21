# Day-0 DevEx Blueprints（標準テンプレート集）

[bootstrap-devex](../SKILL.md) で対象リポジトリへ導入する最小 3 点セットのコピペ用ベースラインです。対象スタックに合わせて不要な節を削って使用してください。

---

## 1. `.gitignore` 最小追加項目

```gitignore
.work/
.local-data/
.env.local
```

---

## 2. `Makefile` 単一入口テンプレート

```makefile
TASK_ID ?= dev
DEVEX_DOCTOR ?= node scripts/devex-doctor.mjs

.PHONY: check-fast check check-e2e env-init env-clean

check-fast:
	@echo "Tier 0: typecheck + lint + pure unit tests (<5s)"

check: check-fast
	@echo "Tier 1: boundary & contract tests with isolated ephemeral state (<30s)"

check-e2e: check
	@echo "Tier 2: verify-<app> E2E / Holdout verification"

env-init:
	@mkdir -p ".local-data/$(TASK_ID)"
	@$(DEVEX_DOCTOR) ports --task-id "$(TASK_ID)"
	@echo "Initialized isolated state for TASK_ID=$(TASK_ID)"

env-clean:
	@rm -rf ".local-data/$(TASK_ID)" ".env.local"
	@echo "Cleaned isolated state for TASK_ID=$(TASK_ID) (never use killall)"
```

---

## 3. スタック別 Tier 0 / Tier 1 具体レシピ

### Python (`ruff` + `mypy` + `unittest`/`pytest`)

- **Tier 0 (`check-fast`)**: `ruff check . && mypy src && python3 -m unittest discover -s tests/unit`
- **Tier 1 (`check`)**: `@$(MAKE) check-fast && pytest tests/integration -q`（SQLite `:memory:` または `$TMPDIR` 一時 DB 使用）

### Node / TypeScript (`tsc` + `biome`/`eslint` + `vitest`/`node --test`)

- **Tier 0 (`check-fast`)**: `tsc --noEmit && biome check . && npm test`
- **Tier 1 (`check`)**: `npm run check-fast && vitest run tests/contract`

### Go (`go vet` + `go test`)

- **Tier 0 (`check-fast`)**: `go vet ./... && go test -short ./...`
- **Tier 1 (`check`)**: `go vet ./... && go test -race ./...`

---

## 4. ポート変数化 `compose.yml` スニペット

```yaml
name: ${COMPOSE_PROJECT_NAME:-app-dev}

services:
  db:
    image: postgres:16-alpine
    ports:
      - "${DB_PORT:-5432}:5432"
```

---

## 5. CI（Local == CI 一致）

### GitHub Actions

```yaml
jobs:
  verify:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - name: Run identical Tier 0+1 unified check
        run: make check
```

### GitLab CI

```yaml
verify:
  script:
    - make check
```

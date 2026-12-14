.DEFAULT_GOAL := help

GO_VERSION := $(shell awk '$$1 == "go" { print $$2; exit }' go.mod)
WEB_PM := $(shell if command -v pnpm >/dev/null 2>&1; then echo pnpm; elif command -v npm >/dev/null 2>&1; then echo npm; fi)

.PHONY: help check-api check-web install api web dev build fmt vet clean

help:
	@printf '%s\n' \
		'make install    Download Go modules and install Web dependencies' \
		'make api        Run Go API with Air or go run fallback' \
		'make web        Run Web development server' \
		'make dev        Run API and Web together' \
		'make build      Build Web and Go API' \
		'make fmt        Format Go files' \
		'make vet        Check Go code for common mistakes' \
		'make clean      Remove build output and dependencies'

check-api:
	@command -v go >/dev/null 2>&1 || { echo 'Go is not installed.'; exit 1; }
	@test -n "$(GO_VERSION)" || { echo 'Go version directive missing in go.mod.'; exit 1; }
	@version="$$(go version | awk '{ sub(/^go/, "", $$3); print $$3 }')"; \
		minimum="$$(printf '%s\n%s\n' "$(GO_VERSION)" "$$version" | sort -V | head -n1)"; \
		[ "$$minimum" = "$(GO_VERSION)" ] || { \
			echo "Go $(GO_VERSION) or newer is required; found $$version."; \
			exit 1; \
		}

check-web:
	@test -n "$(WEB_PM)" || { echo 'Neither pnpm nor npm is installed.'; exit 1; }

install: check-api check-web
	go mod download
	cd web && if [ "$(WEB_PM)" = pnpm ]; then pnpm install --frozen-lockfile; else npm install --no-package-lock; fi

api: check-api
	@if command -v air >/dev/null 2>&1; then \
		air -c .air.toml; \
	else \
		echo 'Air not found; running API with go run.'; \
		go run ./cmd/api; \
	fi

web: check-web
	cd web && $(WEB_PM) run dev

dev:
	$(MAKE) -j2 api web

build: check-api check-web
	cd web && $(WEB_PM) run build
	mkdir -p bin
	go build -o bin/api ./cmd/api

fmt: check-api
	go fmt ./...

vet: check-api
	go vet ./...

clean:
	rm -rf bin tmp web/dist web/node_modules

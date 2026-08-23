PROJECT_NAME ?= evidence-marker

.PHONY: ai
ai: ## aiコンテナにアタッチします。
	docker exec -it $(PROJECT_NAME)-ai-1 bash

.PHONY: setup
setup: ## 依存をインストールして evimark をビルドします。
	npm ci
	npm run build

.PHONY: build
build: ## evimark をビルドします。
	npm run build

.PHONY: test
test: ## テストを実行します。
	npm test

.PHONY: setup-font
setup-font: ## 同梱フォントとそのライセンスを取得し直します（通常はコミット済みで不要）。
	curl -fsSL -o assets/NotoSansJP-Regular.otf \
		https://github.com/notofonts/noto-cjk/raw/main/Sans/SubsetOTF/JP/NotoSansJP-Regular.otf
	# OFL 1.1 は「各コピーに著作権表示とライセンス全文を含めること」を求めるため、
	# フォント本体だけを更新してライセンスを置き去りにしないよう同じターゲットで取得する。
	{ \
		echo "Copyright © 2014-2021 Adobe (http://www.adobe.com/)."; \
		echo "Noto is a trademark of Google Inc."; \
		echo ""; \
		echo "Noto Sans JP (assets/NotoSansJP-Regular.otf)"; \
		echo "Source: https://github.com/notofonts/noto-cjk (Sans/SubsetOTF/JP)"; \
		echo ""; \
		curl -fsSL https://raw.githubusercontent.com/notofonts/noto-cjk/main/Sans/LICENSE; \
	} > assets/NotoSansJP-Regular.LICENSE.txt

.PHONY: fetch-submodules
fetch-submodules: ## サブモジュールを取得します。
	git submodule update --init --recursive

.PHONY: help
help:
	@grep -E '^[0-9a-zA-Z_%-]+:.*?## .*$$' Makefile | awk 'BEGIN {FS = ":.*?## "}; {printf "\033[36m%-30s\033[0m %s\n", $$1, $$2}'
.DEFAULT_GOAL := help

# リリース手順

`@szk302/evidence-marker` を npm registry に公開する手順です。

バージョン算出・CHANGELOG 生成・タグ付け・公開はすべて GitHub Actions が行います。
手作業で `npm publish` を実行することはありません。

## 全体の流れ

```
[手動] Actions から Create Release PR を実行
   ↓  git-cliff が Conventional Commits から次バージョンを算出
   ↓  docs/CHANGELOG.md 生成 + package.json のバージョン更新
   ↓  release/<version> ブランチを push
[自動] "Type: Release" ラベル付きの Draft PR が作られる
   ↓
[手動] 内容を確認して Ready for review → main へマージ
   ↓
[自動] Release ワークフローが起動
   ↓  npm ci → audit signatures → テスト → 同梱ライセンス確認
   ↓  npm publish（provenance 付き）
   ↓  v<version> タグと GitHub Release を作成
   ↓  PR に結果をコメント
```

## 初回のみ必要なセットアップ

以下は一度設定すれば以降不要です。**未設定だとワークフローが失敗します。**

### 1. npm Trusted Publishing の設定

このワークフローは npm トークンを使いません。GitHub の OIDC で認証する
Trusted Publishing 方式です（`id-token: write` 権限がこれに対応）。

[npmjs.com](https://www.npmjs.com/) のパッケージ設定 → *Publishing access* →
*Trusted Publisher* に以下を登録します。

| 項目 | 値 |
| --- | --- |
| Organization / User | `szk302` |
| Repository | `evidence-marker` |
| Workflow filename | `release.yml` |
| Environment | `npm` |

> パッケージが未公開の状態では Trusted Publisher を登録できません。
> **初回だけはローカルから publish する必要があります**（後述）。

### 2. GitHub Environment の作成

リポジトリ設定 → *Environments* → `npm` という名前で作成します。
承認者を設定しておくと、公開前に手動承認を挟めます。

### 3. ラベルの作成

`Type: Release` ラベルを作成します。無いと PR 作成が失敗します。

```bash
gh label create "Type: Release" --color BFD4F2 --description "リリース PR"
```

`.github/release.yml` が参照する他のラベル（`Type: Feature` など）は、
GitHub のリリースノート自動分類に使われます。必要に応じて追加してください。

### 4. Actions に PR 作成を許可

リポジトリ設定 → *Actions* → *General* → *Workflow permissions* で
**Allow GitHub Actions to create and approve pull requests** を有効にします。

## 初回リリース（ローカルから）

Trusted Publishing はパッケージが既に存在していないと設定できないため、
最初の 1 回だけ手元から公開します。

```bash
npm login                # szk302 アカウント
make test                # 48 件すべて通ることを確認
npm publish --access public
```

`--access public` はスコープ付きパッケージを公開するために必須です
（`package.json` の `publishConfig.access` にも設定済みですが、明示しておきます）。

公開後、上の「1. npm Trusted Publishing の設定」を行ってください。
2 回目以降は以下の通常手順のみになります。

## 通常のリリース手順

### 1. Create Release PR を実行

GitHub の *Actions* タブ → **Create Release PR** → *Run workflow*。

`version_type` を選びます。

| 値 | 挙動 |
| --- | --- |
| `auto`（既定） | Conventional Commits から git-cliff が自動判定 |
| `patch` | パッチバージョンを上げる |
| `minor` | マイナーバージョンを上げる |
| `major` | メジャーバージョンを上げる |

`auto` の判定基準は次のとおりです。

- `BREAKING CHANGE` フッター、または `feat!:` のような `!` 付き → **major**
- `feat:` を含む → **minor**
- それ以外（`fix:` など） → **patch**

コミットメッセージが Conventional Commits に従っていないと CHANGELOG から
漏れるため、日々のコミットで型を付けてください（`feat:` / `fix:` / `docs:` /
`refactor:` / `test:` / `chore:` / `ci:`）。

### 2. リリース PR を確認

`release/<version>` ブランチから Draft PR が作られます。確認する点：

- [ ] `package.json` の `version` が意図したバージョンになっている
- [ ] `docs/CHANGELOG.md` に今回の変更が正しく載っている
- [ ] PR 本文のリリースノートに不要な項目が含まれていない

CHANGELOG を手直ししたい場合は、この PR ブランチに直接コミットして構いません。

### 3. マージ

Draft を解除して `main` にマージします。**マージすると即座に公開処理が走ります。**

`Type: Release` ラベルが付いた PR のマージだけがトリガーです。
ラベルを外すと公開されません。

### 4. 結果の確認

Release ワークフローが完了すると PR にコメントが付きます。

- npm: https://www.npmjs.com/package/@szk302/evidence-marker
- GitHub Release: `v<version>` タグ付きで作成されます

## ワークフローが行う検証

公開前に以下を自動でチェックします。失敗した場合は公開されません。

| ステップ | 内容 |
| --- | --- |
| Check if tag exists | `v<version>` タグが既にあれば全処理をスキップ（二重公開の防止） |
| Verify package integrity | `npm audit signatures` で依存の署名を検証 |
| Run tests | `npm test`（ビルド + テスト 48 件） |
| Verify bundled font license is packed | 同梱フォントと OFL ライセンス全文、MIT LICENSE が成果物に入っているか確認 |

最後のチェックは OFL 1.1 の要求（配布物のすべてのコピーに著作権表示と
ライセンス全文を含める）を機械的に担保するためのものです。`package.json` の
`files` を変更したときに気づけるようにしています。

## パッケージ内容の事前確認

公開せずに中身を確認できます。

```bash
npm pack --dry-run
```

現在の構成では 23 ファイル / 展開後 約 4.6MB です（大半は同梱フォント）。

`dist/` は `.gitignore` 対象ですが、`prepack` フックが `npm pack` と `npm publish`
の両方で `npm run build` を走らせるため、成果物には必ず含まれます。`prepublishOnly`
ではなく `prepack` を使っているのは、`npm pack --dry-run` でも走らせて、公開物と
同一の内容をワークフローで検証できるようにするためです。

## トラブルシューティング

### PR 作成が `label not found` で失敗する

`Type: Release` ラベルが未作成です。「3. ラベルの作成」を実施してください。

### `npm publish` が 403 で失敗する

Trusted Publisher の設定と、ワークフローの実行条件（リポジトリ名 /
ワークフローファイル名 / Environment 名）が一致しているか確認してください。
`release.yml` のファイル名や `environment.name: npm` を変更した場合は、
npmjs.com 側の登録も更新が必要です。

### バージョンが上がらない

直前のタグ以降のコミットがすべて `chore(deps)` などスキップ対象だと、
git-cliff が版を上げないことがあります。`version_type` に `patch` を明示して
再実行してください。

### 公開をやり直したい

npm は同じバージョンの再公開を許しません。バージョンを上げて再度リリースして
ください。公開直後（72 時間以内）であれば `npm unpublish` が使えますが、
依存している利用者を壊すため非推奨です。

## 関連ファイル

| パス | 役割 |
| --- | --- |
| `.github/workflows/create-release-pr.yml` | バージョン算出・CHANGELOG 生成・リリース PR 作成 |
| `.github/workflows/release.yml` | 検証・npm publish・タグと GitHub Release 作成 |
| `.github/release.yml` | GitHub のリリースノート自動分類の設定 |
| `cliff.toml` | git-cliff の設定（コミット分類とテンプレート） |
| `docs/CHANGELOG.md` | 自動生成される変更履歴 |
| `Makefile` | `show-next-version-%` / `gen-changelog-%` / `bump-version-%` |

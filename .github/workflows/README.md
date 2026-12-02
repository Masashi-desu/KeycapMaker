# GitHub Actions

`deploy-pages.yml` は、push差分の分類、必要な検証、Pages artifact build、公開branchへのdeployを一つの依存graphとして所有します。branch運用と品質gateの正本は [開発・貢献規約](../../CONTRIBUTING.md) です。

## Job responsibilities

- `Classify changes`: 現在の履歴に含まれる直近の成功コミットからの差分を分類し、`.github/change-policy.json` とpackage/lockfileのsemantic diffから最強classと回帰スコープを出力する
- `Validate documentation`: repository documentationだけのpushで `npm run test:docs` を実行する
- `Regression / <scope>` は差分判定で選ばれた [スコープ](../../test/regression-scopes.json) に対して実行する。各jobが担当するNode・ブラウザテストを実行し、`repository` はactionlintも実行する。1スコープが失敗しても他のjobは最後まで実行する
- `Build Pages artifact`: artifact changeかつtest成功時だけVite buildとartifact uploadを実行する
- `Deploy GitHub Pages`: build成功後、`main` pushまたは明示的manual runだけdeployする

成功した比較元がある場合、metadata-only changeと専用workflow所有として設定した資源では、分類以外のjobをskipします。比較元が見つからない場合は全回帰を実行し、push前のコミットが取得できればその差分でビルドの要否を判定します。manual runは全test、build、deployを要求します。

## Permissions and versions

workflow-level permissionsは空です。checkoutを行うjobに `contents: read`、成功した実行を取得する分類jobに `actions: read`、deploy jobに `pages: write` と `id-token: write` を付与します。

JavaScript Actionは公式stable releaseのcommit SHAへ固定し、Node.js 24 runtime版を使います。workflow lintは公式 `rhysd/actionlint:1.7.12` containerへ固定しています。versionとlicense一覧は [第三者コンポーネントとライセンス](../../docs/third-party-licenses.md) を参照してください。

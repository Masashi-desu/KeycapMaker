# 開発・貢献規約

この文書は、開発環境、branch、品質gate、release、生成物、資源責務、実装規約、文書同期をまとめる正本です。個別directoryのREADMEや `.codex/skills/` は固有の操作だけを補足し、共通規約はここを参照します。

## 開発環境と基本コマンド

GitHub Actionsと同じNode.js 24系を使います。依存関係は `package-lock.json` を正として再現するため、通常の検証では `npm ci` を使います。依存を意図的に更新するときだけnpmでmanifestとlockfileを同時に更新します。

GitHub Actionsのrunnerは `ubuntu-24.04` に固定します。OS更新はworkflowの変更として明示的に検証し、`ubuntu-latest` の自動移行でrelease環境を変えません（[GitHubの移行案内](https://github.com/actions/runner-images/issues/14748)）。

```sh
npm ci
npm run dev
npm test
npm run build
npm run preview
```

個別の検証コマンドは次のとおりです。

- `npm run test:docs`: Markdownのlocal link、文書化したnpm script、全lockfile dependency、利用中Web font/CDN package、bundled font/vendor、READMEのOpen Graph画像を検証する
- `npm run lint:workflows`: actionlintでGitHub Actionsの構文、式、権限、shellを検証する
- `npm test`: 上記文書・font検証を含むNode test suiteを実行する
- `npm run test:affected`: CIと同じ差分判定で、変更に関係するスコープを実行する。`-- --list` で実行予定を確認できる
- `npm run test:scope -- project`: 指定したスコープのNode・ブラウザ回帰テストを実行し、各層の合否を表示する。スコープ一覧は [自動テストガイド](docs/guide/automated-testing.md) を参照する
- `npm run test:browser`: Page Object Modelを使う主要UI flowとWebMCP同期のPlaywright testを、専用Vite serverと隔離されたheadless Chromiumで実行する。初回は `npx playwright install chromium` が必要。構成と追加方針は [自動テスト](docs/guide/automated-testing.md) を参照する
- `npm run test:scope -- parameter-performance` で設計項目を個別に操作し、数値・選択の画面反映時間とモデル描画時間をそれぞれの上限で判定する。測定条件と個別実行は [自動テストガイド](docs/guide/automated-testing.md#パラメータごとの性能回帰) を参照する
- `npm run build`: ViteでGitHub Pages向けの `dist/` を生成する
- `npm run generate:og`: CDNから版・SHA-256固定のManropeを取得し、headless Chromiumで公開用Open Graph PNGを再生成する。初回のbrowser導入と編集箇所は [Open Graph画像](docs/guide/open-graph.md) を参照する。通常のbuildでは再生成やCDN取得を行わない

`npm run lint:workflows` にはactionlint 1.7.12を使います。CIはversion固定の公式containerを使い、ローカルでは同versionのbinaryをPATHへ置きます。

ブラウザテスト用のport 4175が他の作業で使用中の場合は、`KEYCAP_BROWSER_TEST_PORT=4185 npm run test:browser` のように空いているportを指定できます。既存serverは再利用せず、指定したportに検証専用serverを起動します。

## branchとrelease

リモート設定、既存workflow、履歴を照合した現在の責務は次のとおりです。

- `dev`: 通常変更を統合する開発branch
- `main`: GitHub Pages公開を所有するrelease branch兼remote default branch
- `feat/*` など: 必要な場合だけ使う短期branch。`dev` へfast-forward可能またはreview可能な形で統合する

変更はまずローカルで実装し、変更内容に応じたテストと動作確認を行います。依頼者またはメンテナーが結果を確認し、仕様とリモートへの反映先を明示的に承認した時点で、承認された変更を対象ブランチへ push します。確認や仕様の調整が続いている間はローカルで作業を続けます。

通常の統合先は `dev` です。GitHub Pages に本番公開する場合は、`dev` の公開対象をレビューし、本番公開の承認を得て `main` に取り込みます。ブランチ名や公開条件を変える場合は、この文書も同じ変更で更新します。

手動で公開ワークフローを実行する場合も、本番公開の承認が必要です。手動実行では変更分類にかかわらずテスト、ビルド、デプロイを行います。push による自動デプロイは、公開ブランチに公開対象（`artifact`）の変更がある場合に限ります。

```mermaid
gitGraph
  commit id: "main: published"
  branch dev
  checkout dev
  commit id: "dev integration"
  branch feat_example
  checkout feat_example
  commit id: "feature work"
  checkout dev
  merge feat_example id: "merge feature"
  commit id: "build check"
  checkout main
  merge dev id: "dev -> main" tag: "deploy"
  checkout dev
  merge main id: "sync main"
```

## 変更分類と品質gate

分類の正本は `.github/change-policy.json`、判定実装は `scripts/change-classification.mjs` です。複数classが混ざる場合は、`artifact`、`validation`、`documentation`、`metadata` の順に強いgateを使います。未知のfileは安全側で `artifact` に分類します。

| Class | 代表例 | ローカル / CI gate | Build / deploy |
| --- | --- | --- | --- |
| `documentation` | root README、`docs/`、Agent向けMarkdown | `npm run test:docs` | しない |
| `validation` | `test/`、`scripts/`、workflow、validation script | `npm ci` と差分で選ばれた回帰スコープ・workflow lint | しない |
| `metadata` | `package.json` のdescription等だけ、dependency graph不変のlockfile root metadata | change classificationのみ | しない |
| `artifact` | `src/`実装、SCAD、`index.html`、Vite/build設定、`public/`配信物、dependency graph | `npm ci`、差分で選ばれた回帰スコープ・workflow lint、`npm run build` | release branchだけdeploy |

`package.json` はfield差分を、`package-lock.json` はroot metadataを除いたdependency graphを比較します。build script、runtime/build dependency、lockfile package entryが変われば `artifact` です。test/lint scriptだけの変更は `validation` です。専用workflowが所有する資源は `.github/change-policy.json` の `dedicatedWorkflowOwnership` へ登録し、通常workflowとの重複実行を避けます。現在、その対象はありません。

build jobは必須test jobの成功後だけ実行し、deploy jobはbuild成功後だけ実行します。job-level permissionsを使い、Pages writeとOIDC権限はdeploy jobだけに付与します。

回帰を選ぶ際は、[差分とスコープの対応](.github/change-policy.json) と [テストの所属一覧](test/regression-scopes.json) を使います。複数の変更に関係するスコープはまとめて実行します。共通実装や対応が定義されていないファイルを含む場合、または手動の公開ワークフローでは全スコープを検証します。ローカルでの比較基準の指定とCIの比較方法は [自動テストガイド](docs/guide/automated-testing.md#差分に対応するテスト) を参照してください。

## 手動・環境固有の確認

自動gate後、変更した責務に限って [manual-verification.md](docs/guide/manual-verification.md) を使います。

- app-visible UI、preview、runtime asset loadingを変えた: 対応するブラウザ項目
- SCAD geometry、preview mesh、exportを変えた: representative sampleと該当export
- 3MF part構造を変えた: Bambu Studio等の実slicer
- macOS、codec、GPU、real-time frameに依存する処理を変えた: 対応する実環境

root overviewや `docs/` だけの変更では静的な文書gateだけを実行し、本番build、目視、実ブラウザ、Simulator確認は行いません。testやworkflowだけの変更ではCI相当のNode/browser testとlintまでに留めます。`public/` のnoticeやREADMEはPages artifactへコピーされるためbuildまでは通しますが、app-visibleな挙動が変わらないためブラウザ確認は不要です。

## directoryと資源の責務

- `src/`: Web app、状態、i18n、preview、export、SCAD bridge
- `scad/base/`: whole-key orchestrationとexport target
- `scad/modules/`: 再利用geometry
- `scad/presets/`: SCAD固有のnominal constant
- `scad/samples/`: geometry regression用の明示的fixture
- `public/`: Viteが加工せず公開物へコピーするruntime、font、image、license/provenance
- `test/*.test.js`: Nodeで再現できるbehavior、geometry、文書、分類の自動test
- `test/support/`: Node testの共通fixture
- `test/e2e/`: Playwright browser test、Page Object・component、browser fixture
- `docs/architecture/`: 現行の構造とcontract
- `docs/guide/`: 手動確認と個別の運用ガイド
- `docs/decisions/`: 歴史的な判断記録。現行仕様と衝突する場合はarchitecture/guideを優先する
- `docs/backlog/`: 未採用または未完了の将来案
- `docs/design/`: 過去のPencil sourceとrender。現在の実装仕様の正本ではない
- `.codex/skills/`: repository固有作業を補助するAgent手順。共通規約を複製しない

`dist/` と `.tmp/` は無視対象の生成物・調査用一時成果物です。継続保守の必須入力、出典の唯一の証拠、release commit対象にしません。再現に必要なfixture、official asset、license/provenanceは責務に合う追跡directoryへ置きます。

## 実装上の共通規約

- previewとexportの責務、body/top-hat/rim/homing/legendの体積責務を保つ
- shape初期値と表示groupは `src/data/keycap-shapes/*.json`、SCAD parameter mappingは `src/lib/keycap-scad-bundle.js` を正とする
- font/icon attributionはdata定義から実文を表示し、抽象的な警告文を別実装しない
- user inputの長文全般へ一律の改行規則を課さない。現在の折返し契約は、`.font-attribution-card__body` の改行保持とURL折返し、`.import-binding-notice__name` / `__value` の長いJSON path/value、`.preview-color-option__label` の選択肢labelに限定する。export dialog titleのようにellipsisを契約とする箇所は変更しない
- 新しい外部資源は、公式source、version、license本文、必要なnotice、利用箇所を確認してから追加する

## 画面アイコンの更新

設計カード、詳細パラメーター、各画面の操作アイコンは [keycap-ui.iconyard.json](keycap-ui.iconyard.json) を編集元にします。

1. [IconYard](https://masashi-desu.github.io/IconYard/) を開き、ヘッダーのプロジェクト名 →「JSONから読み込む」で編集元を開きます。
2. 既存の絵柄は同じIDのまま編集します。新規の絵柄には用途が分かる名前とカテゴリを付け、プロジェクト共通のグリッド・線幅に合わせて描きます。
3. 「保存」→「JSONをダウンロード」で編集元を更新します。同じ状態で「アイコンライブラリをダウンロード（ZIP）」を実行し、展開した `keycap-ui/` フォルダーで [public/keycap-ui/](public/keycap-ui/) を置き換えます。削除したSVGもこのとき取り除きます。
4. 画面では [renderUiIcon](src/lib/ui-icons.js) に [icons.json](public/keycap-ui/icons.json) の `path` にあるSVGのファイル名（拡張子を除く）を渡します。設計タブの設定項目を追加する際は、[フィールド定義](src/main.js) の `icon` にこのファイル名を指定します。印字は同じ定義を9か所で共有します。色は配置先の文字色に追従します。操作名はボタンのテキストまたは `aria-label` で指定します。
5. `npm test` でプロジェクト・一覧・SVGの一致を確認し、ライト・ダークの実際の表示サイズで形と向きを確認します。編集元と書き出し結果を一緒にコミットします。

## UIの配色とテーマを維持する実装規約

UIの配色を追加・変更するときは、明示的な指定がなくてもライトモードとダークモードの両方を対象にします。1色だけ指定された場合も、その色を基準にもう一方のテーマで読める対応色を定義し、切り替え可能な配色として実装します。

- UIの色値は `src/theme.css` に集約し、文字、背景、境界、フォーカス、警告、危険操作、塗り上の文字、影などの役割を表すCSS custom propertyで管理する。すべてのtokenをlight / darkの両selectorで定義し、片方だけの定義や部品内の固定色を追加しない
- 部品のCSS、HTML、JavaScriptではtheme tokenを参照する。`color-mix()` はtoken同士で合成し、透過色は `rgb(var(--役割-rgb) / alpha)` で表す。`transparent`、`currentColor`、`inherit`、動的なユーザーデータの表示は使える。hex、固定RGB/HSL、名前付きの実色を部品へ直接書かない
- 通常、hover、focus、disabled、選択状態を両テーマで確認する。背景と文字・アイコンを組で設計し、小さな有効文字は4.5:1以上、操作を識別する主要アイコン・境界・フォーカスは3:1以上を目安とする。警告や危険操作は専用の役割を使い、個別部品のdark overrideで補修しない
- キーキャップの製造色、ユーザーが指定した部品色、実色を選ぶswatch、3Dの材質・照明・exportの色情報はUIテーマと区別する。テーマ切り替えで編集データや製造色を変更しない。UI上のswatchの枠やpopoverはtheme tokenを使う
- UIとWebMCPで変更したstateの表示に同じstylesheetを使う。配色だけの変更は新しいtoolやschemaを追加しない。既存のtheme操作の公開範囲は [WebMCP操作契約](docs/architecture/webmcp.md) に従う
- `npm test` のtheme policy testで、paletteの両テーマ定義と部品CSSへの固定色混入を確認する。影響する部品のbrowser test・目視確認も両テーマで行い、対応するPOMと [手動確認](docs/guide/manual-verification.md) を同じ変更で維持する

## 自動テストとPOMを維持する実装規約

新規・変更するUIのbrowser testは、Page Object Model（POM）で保守します。構成、追加手順、実行方法の詳細は [自動テストガイド](docs/guide/automated-testing.md) を参照してください。

- UIのlocator、DOM操作、画面遷移、UI状態を待つ処理は `test/e2e/pages/` のPage Object・componentに集約する。specへselector、`page.locator` / `page.getByRole`、直接のclick/fill、DOM評価処理を書かない
- specは `test/e2e/fixtures.js` の `test` / `expect` とPage Objectを使い、ユーザーの操作と期待結果を記述する。Page Objectは操作と状態取得を担当し、成功・失敗のassertionを持たない。検証にはPage Objectが公開するlocatorまたは戻り値を使う
- 追加時は既存のPage Object・componentを拡張する。別の画面・componentは責務ごとに分け、共通化の必要がないBase Pageや、複数画面を抱える巨大なPage Objectを追加しない
- browser起動、隔離、通信制御、mock登録、cleanupはconfig / fixture / supportで管理する。WebMCPのtool実行は `WebMcpClient` を使い、UIの操作検証をWebMCP呼び出しだけで代替しない。mock登録APIによる確認とnative APIの互換性確認を区別する
- ユーザー操作を追加・変更した場合は、UIの連携・保存結果・非同期完了を既存browser caseで検証できるか確認し、必要なPOMとspecを同じ変更で追加・更新する。境界値、入力正規化、形式互換、geometryの網羅はNode testで確認し、browser testへ同じ組み合わせを重複させない
- 各caseを独立させる。固定時間のsleepで待たず、locatorのauto-waitや完了eventを使う。UI変更時は該当Page Objectを修正し、既存flowの期待結果と独自のassertionを維持する
- 各テストファイルは、主に検証する振る舞いに従って [スコープ一覧](test/regression-scopes.json) の1か所に登録する。異なる責務を独立して検証するcaseは対応するspecへ分ける。複数画面を通る一連の操作は、その結果を保証するスコープに置く。共通の画面操作はスコープをまたいで同じPOMを使う
- 追加・移動したテストは対象スコープ単独で通し、差分で選ばれた回帰スコープを検証する。スコープの追加・変更時はガイドの一覧、パスの対応と実行例を同期する。CIは選ばれたスコープごとにjobを生成し、選択されたjobの成功をbuildの条件とする

reviewでは「specにUI実装の詳細が漏れていないか」「POMがユーザー操作を表しているか」「画面・WebMCP・保存結果の必要な回帰検証があるか」「重複を増やしていないか」「変更classのgateが成功したか」を確認します。

## WebMCPを維持する実装規約

WebMCPは通常UIと同じアプリ機能の入口です。現行のtool、対象範囲、ブラウザ互換、結果形式は [WebMCP操作契約](docs/architecture/webmcp.md)、利用と実環境確認は [WebMCPガイド](docs/guide/webmcp.md) を正とします。

- ユーザー操作を追加・変更・削除するchangeでは、対応するtoolまたはcatalogも同じchangeで更新する。公開しない操作は対象外にする理由とUI経路を操作契約に記録する。画面の一時的なpopover操作そのものをtoolにする必要はない
- UIとtoolを同じsemantic commandにつなぎ、toolからDOM click、selector、疑似input eventで機能を実行しない。shapeのreset、preset、連動値、派生値、project同期をtool側で複製しない
- 編集項目はshape fieldGroups、UI field configとcomposite control定義を正とし、parameter schemaとfield catalogをそこから生成する。新しいフィールドには型、単位、説明、選択肢、制約を用意する。schema用の手書きパラメータ一覧や初期font一覧を別管理しない
- profile/font/他の値に依存する制約は実行時のdraftから解決する。部分updateは全項目を検証してから反映し、未知key、型違い、不正なIDを成功扱いにしない。toolの成功結果は実際の適用値・現在状態を返す
- 状態の観測値と再入力可能なデータを別契約にする。派生値や表示状態を入力payloadへ混ぜず、再入力データはUI metadata / canonical serializerから生成する。一括変更は全入力と参照を検証してから一度だけ反映し、同じplacement / editor処理を使う
- tool名とJSON Schema、必須入力、description、readOnly/untrusted/consequential annotation、結果の `contractVersion` とerror codeは公開契約として扱う。互換を壊す変更はversion、利用例、testを同時に更新する。user/import由来の文面をtoolの指示として扱わない
- previewのモデル生成完了とcanvas描画完了を分けて返し、全体表示は全割り当ての描画を確認する。request / 対象snapshotの一致を検証し、古い完了、部分失敗、待機期限切れを成功扱いしない
- preview/export/import等の非同期処理は必要な完了を待ち、失敗をtool結果に反映する。長時間処理の重複、古いpreview結果、AbortSignal、download直前のキャンセルを考慮する。ローカル保存の完了や未検証のブラウザ機能を保証しない
- ブラウザAPIの差は `src/lib/webmcp.js` に閉じ込める。公式ドラフトを確認してfeature detectionし、未対応ブラウザの通常UIを保つ。HMR/登録失敗では自分が所有するtoolだけを解除する
- 対応testに正常系、意味のある無効入力、失敗/排他/キャンセル、UIとの同期のうち変更した責務を追加する。browser smokeでは実際の編集・project/exportへの反映を確認する。mock APIによる確認とネイティブAPIの確認を区別する

review時には「機能変更がWebMCP経由でも利用可能か」「追加フィールドがcatalog/schemaへ反映されるか」「既存UIと同じ結果になるか」「操作契約とtestが同期しているか」を確認します。既存toolで表現できる機能はそのcommand/catalogを拡張し、不要にtool数を増やしません。

## 文書・実装・test・workflowの同期

- 構造またはcontractを変える: `docs/architecture/` と対応testを更新する
- ユーザー操作、編集項目、import/exportを変える: WebMCP command/catalog/schema、`docs/architecture/webmcp.md`、`docs/guide/webmcp.md` と対応testを同期する
- operator手順または品質gateを変える: `CONTRIBUTING.md`、`docs/guide/`、npm script、workflow、分類testを更新する
- 採用済みの長期判断を変える: `docs/decisions/decision-log.md` に追記し、現行仕様はarchitecture/guideへ反映する
- 未採用案を実装した: backlogを現行仕様へ統合し、backlog側へ採用済み状態と参照先を残すか削除する
- dependency、font、icon、vendored code、外部assetを変える: [第三者コンポーネントとライセンス](docs/third-party-licenses.md)、同梱notice/provenance、静的validatorを同期する
- metadataまたはOpen Graph画像を変える: `index.html` とroot overviewの画像参照を同期する
- 追跡fileを検証後に変えた: 変更classを再判定し、必要なgateを再実行する

## commit、push、Actions確認

**ローカルでの確認**

1. 未追跡ファイルを含めて差分を確認し、今回の変更に関係するものだけをコミットの対象にする。
2. 変更分類に応じた品質チェックと必要な手動確認を行い、変更内容と確認結果を依頼者またはメンテナーに共有する。

**仕様と反映先の承認後**

1. `git fetch --prune` を実行し、作業ブランチ、反映先、リリースブランチの差分を確認する。
2. push 対象のコミットが承認された内容と一致することを確認し、承認されたリモートブランチへ fast-forward で push する。
3. GitHub Actions で変更分類、必要なジョブの成功、対象外のジョブのスキップ、警告や注釈の有無を確認する。
4. 失敗や非推奨の Action・ランタイムの警告があれば、公式の安定版と実装を確認して修正し、該当する品質チェックを再実行する。仕様や反映範囲が変わった場合は、再度承認を得てから反映する。

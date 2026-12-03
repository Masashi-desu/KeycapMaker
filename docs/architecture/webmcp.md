# WebMCP 操作契約

KeycapMakerはブラウザ内のアプリ操作をWebMCPのimperative APIで公開します。WebMCPはブラウザ内で動作します。開発用のローカルフォルダー起動では端末上の保存サービスを任意で使用します。契約versionは `3` です。version 3では、全exportで画面上のライセンス確認とユーザーの同意を待ちます。version 2の自動downloadから変更するためversionを更新し、入力schemaは維持します。

## 責務と登録

- `src/lib/webmcp.js`: ツール名、説明、JSON Schema、入力検証、結果形式、変更操作の排他、ブラウザAPIの互換処理
- `src/main.js`: UIフィールドからcatalog / parameter schemaを生成し、既存のproject、import、preview、export処理へ接続するcommand adapter
- `applyEditorFieldValue`: UIとWebMCPで共有する編集処理。shape切替の初期値、stem適合値、表面形状preset、corner radius、icon fill、派生値を同じルールで更新する
- `src/lib/project-batch.js`: 一括proposalの検証とUI / tool共通のplacement更新
- `src/lib/preview-completion.js`: AbortSignalと期限を伴う描画完了待機
- `test/webmcp.test.js`: 公開契約、入力検証、排他、キャンセル、未対応環境、登録失敗と解除の回帰test

`document.modelContext.registerTool(tool, { signal })` を優先し、初期origin trial向けに `navigator.modelContext` もfeature detectionします。APIがない環境では登録を省略して通常UIを継続します。初回描画時に登録し、load時に未対応だった場合だけ再確認します。Vite HMR時は登録用AbortControllerで自分のtoolを解除します。初期APIの `unregisterTool` が存在するときは自分のtool名だけを解除します。登録途中の失敗は自分の登録を取り消してconsoleへ記録します。`provideContext` / `clearContext` による他toolの置換は行いません。

新しいoriginへ公開する `exposedTo` は指定しません。これはページ内toolであり、通常のMCPクライアントへ接続するHTTP/stdioサーバーではありません。エージェント側に対応ブラウザまたはブラウザ拡張が必要です。未対応環境へ独自のglobal APIを注入するpolyfillは配信しません。

## ツール一覧

| 名前 | 入力・結果 |
| --- | --- |
| `keycap_get_state` | 引数 `{}`。観測専用の `observedParams`、`preview.geometry` と `preview.display`、export状態、project名、keycap ID一覧、keyboard（groupsと各キーのgroupIdを含む）とplacements、未割当import項目を返す。nullのgroupIdは所属不明 |
| `keycap_get_project_diagnostics` | 引数 `{}`。直近のプロジェクト読込の `{ status, blocksOverwrite, diagnostics }` を返す。初回読込前は `null`。成功・失敗とも画面の読み込み診断と共通。 |
| `keycap_save_project_folder` | 引数 `{}`。UIで選択・許可済みの元フォルダーへ保存する。成功時は更新した相対パス `updatedPaths`、更新STEPの `stepPaths`、`pathChanges`（`keycapId`、`oldPath`、`newPath`、`oldFileRetained`）、保存中に追加編集があれば `isDirty: true` を返す。 |
| `keycap_get_input` | 任意の `keycapIds`（1〜256個、省略時はactive）。選択を変えず、各キーの `keycapId`、`updateParams`、現行schemaのcanonicalな `editorPayload` を返す |
| `keycap_get_catalog` | `section`: `shapes` / `fields` / `fonts` / `icons`。fieldsは任意の `shapeProfile` と `keys`（1〜32個）または `query` で絞り込める。font/icon検索は `query` と `limit`（1〜100）、iconは `iconSet` を指定できる |
| `keycap_update` | `params` に部分更新を渡す。active project entryとUIを同期して実際のstateを返す。子で変更したパラメーターは上書きとして保持し、`shapeProfile` は親で編集する |
| `keycap_project` | `action`: `add` / `select` / `delete` / `rename` / `move` / `add-child` / `reset-overrides`。select/delete/move/add-childには `keycapId`、renameには `name`、moveには `offset`、reset-overridesには `keys` が必要 |
| `keycap_import_editor` | `payload` にcanonicalまたはsparse互換editor JSONを渡す。ファイルdropと同じimporterで新しいproject keycapを追加する |
| `keycap_set_keyboard` | `layout` にKLE / QMK / VIA / Vial / KeycapMakerのJSON objectまたはarray、必要なら0始まりの `layoutIndex` を渡す。boardを置換し旧placementsを解除する |
| `keycap_assign` | `slotId` と任意の `keycapId`。既存の割り当てを置き換えるときは位置補正を保持し、keycapId省略で割り当てを解除 |
| `keycap_batch` | `keycaps`（1〜256個）と/または `assignments`（1〜4096個）。新規キーは `ref` と `params` または `payload`、任意の `baseKeycapId`。割り当ては `slotId` と `keycapRef` または既存 `keycapId`、両方省略で解除。`created` のref / keycapId対応、assignedCount / clearedCount、stateを返す |
| `keycap_set_view` | `tab`: `design` / `project` / `keyboard`、または `previewMode`: `keycap` / `keyboard`。boardがある場合、designへの移動でkeycap、keyboardへの移動でkeyboard previewを選ぶ。同じtabの再指定とprojectへの移動は現在表示を保持し、明示したpreviewModeを優先する。keyboard previewにはboardが必要 |
| `keycap_preview` | 任意の `mode`: `keycap` / `keyboard`（省略時は現在表示）、`timeoutMs`: 100〜300000（既定120000）。モデル生成とcanvasフレームの描画完了を待ち、geometryとdisplayを含むstateを返す |
| `keycap_export` | `format`: `editor-data` / `3mf` / `keyboard-3mf` / `step` / `stl` / `project-zip`。画面でユーザーが利用条件を確認し、チェックして同意するまで待つ。生成とdownload開始後、filename、byteLength、stateを返す。拒否はconsent_declined。keyboard-3mfは配置済みキーを出力し、keyCount / groupCount / unknownCountも返す。project-zipはUIと同じ [プロジェクトフォルダー](project-data.md) を格納する。`KeycapMaker.json` には `editorUrl` と `editInstructions` が入り、配置済みキーがあれば `common/keyboard.3mf` も含む |

shape固有フィールド、font style、iconはcatalogから現在の値と選択肢を確認して指定します。field catalogはkey、typeを含むschema、label、説明、単位、value、UIのvisible/disabledを返します。表示条件によって隠れた設定も事前編集できます。UIのu補助入力と基準幅のブラウザ設定はmmによる編集と重なるブラウザ設定なのでtoolに含めず、長さはmm、角度はdegreeで指定します。

現時点の公開対象外は、視覚的な調整が中心のpreview camera、一時的なtheme/locale設定、ファイル権限とbinary入力を伴うローカルfont・project ZIPのimport、元フォルダーの選択と権限許可、元資源の選択UIを伴うGitHub探索です。既存UIから利用し、agentが取得したkeyboard定義のJSONは `keycap_set_keyboard` へ渡せます。placementの個別offset/回転補正は視覚的な位置調整として専用UI操作を維持しており、現行toolは既存補正値を保つ割り当て/解除を公開します。board削除は配置名・割り当て数を確認して一括削除するため、初期状態で閉じた配置パネルの危険ゾーンとブラウザ確認ダイアログによるUI経路だけを公開します。カードの開閉は一時的な表示操作なのでtoolを追加しません。これらをtoolへ追加するときも既存UIの処理を共通化します。タブ移動とプレビュー切り替えは既存commandからUIと共通の処理を使い、入力schemaを維持します。

## 編集と結果の契約

fieldsの `previewView` は、設計画面でその項目にフォーカスしたときに見える面です。`overview`、`top`、`underside`、`front`、`back`、`left`、`right` に加え、斜めから見る `top-oblique`、`underside-oblique`、および対象の角から見る `top-front-left`、`top-front-right`、`top-back-left`、`top-back-right` があります。名称のように視点を保つ項目は `null` です。`previewZoom` は画面サイズに合わせた初期カメラ距離に対する倍率です。1より大きいと近づき、小さいと離れ、`null` のときは現在の倍率を保ちます。単体プレビューでは、フォーカス時に現在の向きから指定の面まで滑らかに回転します。WebMCPによる編集・一括更新にはフォーカス操作がないため、現在の視点を保ちます。

設計の「印字」で上面5か所・側面4か所を選ぶセグメントコントロールは、編集欄の表示位置を切り替える一時的なUI状態なのでtoolの公開対象外です。各位置の有効化・文字・色などは、表示中の位置にかかわらず既存の `keycap_get_catalog` と `keycap_update` で取得・編集できます。

`add-child` は最上位のキーを親に指定し、画面で「バリエーション」と呼ぶ子を新規作成・選択します。`name` を省略すると画面の言語に合わせた既定名が付きます。親で有効な項目は、子で上書きしている項目を除いて同期します。`keycap_get_state` の子エントリーには `parentKeycapId` と `parameterOverrides` が含まれます。`reset-overrides` では選択中の子で上書きされているキーをまとめて解除できます。子が選択されていない、未上書きキーを含む、子を親に指定する、子の `shapeProfile` を更新する場合は `invalid_input` を返します。存在しない親IDは `not_found` を返します。`move` は親同士または同じ親の子同士の表示順を変えます。最後のキーは削除不可で、親を削除すると子は現在値で独立します。子の一覧を開閉する操作と横スクロールは一時的な表示操作です。

配置位置の補正と割り当て済みキーキャップの編集入口は、配置パネルの `この位置のキーキャップ` カード内にまとめます。補正は既存のUI専用操作、編集対象の選択は既存のproject選択処理を維持し、カード配置の変更でtoolやschemaを追加しません。

設計セグメントの継承情報から設定グループや印字位置へ移動する操作は、フォームの表示とフォーカスを変えるUI専用操作です。上書きの読み取りと解除には、既存の `keycap_get_state` と `keycap_project` の `reset-overrides` を使います。

プロジェクト一覧で親キーキャップやバリエーションの `配置先` ダイアログを開く操作は、一時的な表示なのでUI専用です。図からの配置・置き換え・解除は `keycap_assign` と同じ割り当て処理を使用します。WebMCPでは `keycap_get_state` の `project.placements` を対象の `keycapId` で絞り、`project.keyboard.keys` の `id` を割り当ての `slotId` と照合すると同じ割り当てを確認できます。

登録時のparameter schemaは全shapeのUIフィールド定義を集約して生成します。shapeやfontで変わる制約・enumを固定しません。実行時はdraftに対して現在のフィールド制約と選択肢を検証します。shape、主要寸法、制御値を依存値より先に適用します。未知のkey、型違い、非有限number、長すぎるtext、不正な色、存在しないshape/font/icon/IDは失敗を返します。部分編集は全項目をdraft上で処理し、成功時だけstateを置換するので途中で失敗しても一部だけ反映しません。既存の派生値・寸法正規化は保持し、結果のobservedParamsを実際の適用値として扱います。

成功は `{ ok: true, contractVersion: 3, data }`、失敗は `{ ok: false, contractVersion: 3, error: { code, message } }` です。主なcodeは `invalid_input`、`not_found`、`busy`、`preview_failed`、`preview_superseded`、`preview_timeout`、`export_failed`、`consent_declined`、`operation_failed`。DOM要素、関数、mesh本体、画像data URLを返しません。ユーザー名やimport内の文面はdataとして扱います。読み取りtoolに `readOnlyHint`、ユーザー由来の結果に `untrustedContentHint`、削除・置換・downloadを含むtoolに `consequentialHint` を付けます。

## フォルダーの保存と読み込み診断

`keycap_get_state.data.projectFolder` は保存先の名前、`backend`（`browser` / `local`）、`writable`、`blocksOverwrite`、最近の保存結果とエラーを返します。実行中も読み取りツールで観測できます。

`keycap_save_project_folder` は生成とローカル反映の完了後に成功します。保存先や権限が未確定なら `project_permission_required`、安全に解釈できない診断があれば `project_incompatible`、外部変更は `project_conflict`、復元が必要な場合は `project_recovery_required` を返します。対象パスを特定できる場合は `error.details.paths` に入ります。ローカル起動の書き込み処理は作成済みのスナップショットを渡した後はローカルプロセスが完了まで管理します。ブラウザによる直接書き込みはコミット前のAbortSignalで巻き戻しを試みます。

レポートの診断項目は `filePath`、JSON Pointerの `itemPath`（空文字はファイル全体）、`code`、`reason`、`severity`（`error` / `warning` / `info`）、`disposition` を持ちます。元の値・採用値は `originalValue` / `adoptedValue`、スキーマは `detectedVersion` / `supportedVersions`、参照元は `referencingFilePath` / `referencingItemPath` で取得できます。`not_adopted` は元の値を採用できなかった状態、`preserved` は未反映のフィールドを元のJSONに保持した状態です。読み込めなかったプロジェクトでも `status: "failed"` のレポートを取得できます。

## 観測データと再入力データ

`get_state.observedParams` は現在の実値と計算結果を含む観測専用データです。`stemEnabled` / `topVisibleCenterHeight` のような派生値やshape固有の補助値を、update/import/batchへコピーしません。version 1の `data.params` はversion 2で `data.observedParams` へ移し、previewの旧status / partsは `data.preview.geometry` へ移しています。

`get_input` は同じUI field metadataから現在visibleかつenabledで制約を満たす項目だけを `updateParams` に収め、`keycap_update({ params: updateParams })` へ渡せます。隠れた設定まで完全に複製する場合は `editorPayload` を `keycap_import_editor({ payload: editorPayload })` またはbatchのpayloadへ渡します。editorPayloadは現在の適用値から標準editor-data serializerで作り、派生値や元ファイルの未反映項目を含めません。keycapIdsでproject内の複数デザインを選択せず取得できます。ローカルfontのbinary等を含むproject ZIPの代替ではありません。

子の `updateParams` からは継承する `shapeProfile` を省きます。`editorPayload` は適用済みの形とパラメーターで独立キーを作る入力です。子として再作成するときは `add-child` と `update` を使い、親子関係ごと保存する場合はプロジェクトZIPか元フォルダーに保存します。

## 一括作成と割り当て

batchは全入力の型、shape依存の制約、参照、配置先を検証したproposalを作り、最後のAbortSignal確認後に一度だけ反映します。途中の失敗でデザインや割り当てを部分適用しません。`keycaps` / `assignments` の少なくとも片方が必要で、入力全体は8 MiB以内です。重複ref、重複slotId、存在しないID / ref、paramsとpayloadの同時指定、keycapIdとkeycapRefの同時指定を拒否します。payloadが現行schemaのcanonical editor-dataでない場合や未反映項目がある場合も拒否し、寛容なファイルimportと区別します。

paramsは既定shapeの初期値への部分更新です。shapeProfileを指定するとUIと同じresetを適用します。baseKeycapIdがあれば既存デザインを複製して更新します。payloadとbaseKeycapIdは併用できません。新規キーを複数slotから同じkeycapRefで参照でき、割り当てだけのbatchも使えます。単独UI割り当てと共通のplacement処理で既存XY / 高さ / 回転補正を保持し、active keycapを変えません。新規キーのサムネイルは既存placeholderを使い、モデル生成はプレビュー時に行います。`created` は入力refと新しい永続IDの対応、assignedCount / clearedCountは今回の変更件数です。

## ダウンロードの同意

全形式でUIとtool共通の `DownloadConsentGate` を通り、ファイルの生成前に同意画面を開きます。選択されたフォント・アイコンのライセンス名、配布元、既存registryとi18nの帰属実文を表示し、文字・図柄・ロゴ・デザインなどの知的財産の利用条件に従うことを案内します。マイフォントや未読み込みfontは条件を推測せず、提供元の利用条件確認を促します。印字オブジェクトの生成と同じ有効化・内容判定を使い、無効な印字欄や空白だけの文字からフォント・アイコンを収集しません。単体はそのキー、配置3MFは割り当てたキー、ZIPは全キーの使用資源を重複排除して表示します。STEP/STLには印字を含まないため一覧に資源を表示せず、対象がない旨と知的財産の案内・同意確認を表示します。JSON・ZIPが保持する無効な印字設定自体は変更しません。

同意checkboxは毎回未選択です。確認後の「同意してダウンロード」で、そのファイルのdownloadに一度だけ使えるgrantを発行します。キャンセル・閉じる・Escでは生成もdownloadも行わず、状態はcancelled、toolはconsent_declinedを返します。`get_state.export.consentPending` で画面の待機を観測でき、待機中の変更toolはbusyです。AbortSignalで待機を終了し、画面と排他を解除します。

同意を代行するtoolや入力parameterは公開しません。ユーザー自身がライセンス・利用条件を確認する操作なので画面専用とし、エージェントはexportを開始してユーザーの操作を待ちます。背景をinertにするnative dialogでTabのfocusを閉じ込め、Escはこの画面だけを閉じます。アプリの再描画でも確認画面とチェック状態を維持します。同意は保存・再利用せず、次のファイルで改めて求めます。

## 非同期処理と表示完了

toolによる変更操作は排他で、先行toolやUIのexport / project保存 / keyboard読込が実行中なら `busy` を返します。get_state / get_input / catalogは実行中も利用できます。同意画面を閉じた後の生成中はUIでの通常編集を継続できます。単体exportは呼び出し時のparams、配置全体3MFとproject ZIPは開始時のproject snapshotを使い、保存中の追加編集はdirty状態を維持します。

`keycap_get_state` の `observedParams` はドラッグ中も直近の確定値を返します。画面の数値欄はその値に追従し、モデルの描画完了は次のプレビュー要求の状態で確認できます。

`preview.geometry` はactive keycapの生成状態で、isCurrentは現在の対象・paramsと生成snapshotの一致を示します。`preview.display` は実際の表示要求の状態で、status（idle / running / ready / empty / error / stale）、requestId、mode、rendered、keyCount、assignedCount、renderedAssignedCount、modelCount、partCount、errorsを返します。keyboard表示では全割り当てのモデルをsnapshotから生成し、共有デザインは一度だけ生成します。初回requestAnimationFrameでThree.jsがcanvasへ描画した後だけreadyにし、対応するDOMのpreview stageにもrequestId / status / renderedとaria-busyを反映します。OSの画面提示やGPUの物理的な走査完了は保証しません。

`keycap_preview({ mode: "keyboard" })` は表示を全体に切り替えて、モデル生成とcanvasフレームを待ちます。全割り当てが描画できて初めて成功し、未割り当てslotはガイド表示のままです。モデル失敗はerror / preview_failed、途中で配置・割り当て・対象params・表示modeが変わるか表示要求が差し替わるとpreview_superseded、待機期限を過ぎるとpreview_timeoutを返します。部分表示が残っても成功扱いしません。読み取り時に現在データと表示snapshotが異なる場合はstale / rendered:falseとして返すため、古いreadyを新しい入力の完了と混同しません。傾きの入力モードだけを切り替えた場合は進行中の生成や描画済みモデルを引き継ぎます。その他のパラメータを含むupdateは生成を予約し、batchは全体表示中なら再描画を予約します。操作結果の成功とプレビューの成功は別です。

ブラウザが実行用AbortSignalを提供する場合は開始前と長時間処理後、download直前に確認し、project ZIPでは各keycapの生成前にも確認します。配置全体3MFでは各配置先とOFF partの生成前後にも確認します。previewのキャンセル・期限切れは待機を終了しますが、UIと共有する生成・描画は継続する場合があります。進行中のOpenSCAD workerジョブの強制停止や、すでに反映した編集・import・downloadの巻き戻しは保証しません。export成功は生成とdownload開始の成功であり、ブラウザの保存完了やローカルファイルpathを保証しません。STEP/STLの単色・legend省略契約は従来どおりです。

## 参照・保守

全体プレビューのモデル生成エラーは、配置ファイルの読み込み結果と別の表示状態で保持します。プレビューが成功しても読み込みエラーを消さず、モデル生成エラーは次の成功した全体プレビューで解消します。単体キーの生成が遅れて完了した場合は、同じ配置・編集値で進行中または描画済みの全体プレビューを引き継ぎます。

APIの基準は2026-09-30版 [WebMCP公式ドラフト](https://webmachinelearning.github.io/webmcp/)。ブラウザ実装の確認は [Chrome imperative API](https://developer.chrome.com/docs/ai/webmcp/imperative-api) を参照します。ドラフトの変更時はcompatibility adapterとregistration testを同時に更新します。

機能追加時の義務は [CONTRIBUTING.md](../../CONTRIBUTING.md)、利用例と実環境確認は [WebMCPガイド](../guide/webmcp.md) を正とします。

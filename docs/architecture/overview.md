# アプリ全体像

## 現在のプロダクト範囲

KeycapMaker は、GitHub Pages で配信するクライアントサイド完結のキーキャップ編集アプリです。現在の主要機能は次のとおりです。

- キーキャップ形状の編集
- legend の文字列、書体、font 内 style、明示的な太さ補正、位置、高さの編集。キートップ legend は埋め込み量も編集できる
- homing bar と stem 方式の切り替え
- typewriter shape 専用の key rim 追加
- Three.js によるプレビュー
- 複数キーキャップをまとめるプロジェクト
- 物理キーボード配置のファイル / GitHub 読み込み、キーキャップの割り当て、全体プレビュー
- 3MF の書き出し
- CAD 交換用 STEP の書き出し
- 単色形状用 STL の書き出し
- 編集再開用 JSON の保存とドラッグ & ドロップ読み込み
- WebMCP対応ブラウザのエージェントによる編集、project、keyboard割当、preview / export操作

## 実装上の固定前提

- 画面アイコンは [IconYardの編集プロジェクト](../../keycap-ui.iconyard.json) から書き出したSVGをローカル配信し、CSSマスクでテーマの文字色を適用する。キーに印字するアイコンは選択した素材プロバイダーから取得する
- 配信は GitHub Pages を使う
- サーバーサイド処理は前提にしない
- OpenSCAD 実行、プレビュー、export はブラウザ内で完結させる
- preview と export は責務を分ける
- body / legend は separate volume を維持する
- 色指定は補助情報であり、部位の意味づけは別体積構造を優先する

## コードの主な責務

### UI と状態管理

- `src/theme.css`
  UIの役割別paletteをlight / darkの両テーマで定義する。固定の色値はこのファイルに集約する
- `src/styles.css`
  theme tokenを参照して各UI部品と状態の表示を組み立てる。製造色などのユーザーデータは実色で表示する
- `src/lib/overlay-scrollbars.js`
  ページとパネルのスクロール領域に共通のオーバーレイスクロールバーを適用する。既存要素がスクロール位置とイベントを保持する
- `src/main.js`
  アプリ状態、フォーム、プレビュー更新、export、JSON 入出力の中心
- `src/lib/editor-data.js`
  編集データ JSON の canonical export と、欠損を defaults で補う互換入力 JSON の import を扱う
- `src/lib/webmcp.js`
  WebMCP tool、入力schema / 検証、結果契約、変更操作の排他、ブラウザ互換と登録解除を扱う。`main.js` のUI共通編集処理と既存のproject / preview / export処理へ接続する
- `src/lib/project-data.js`
  複数キーキャップを束ねる project manifest と project 内 keycap entry の正規化を扱う
- `src/data/keycap-shape-registry.js`
  shape JSON の集約、selector、既定 shape の解決
- `src/data/keycap-shapes/*.json`
  shape ごとの初期値、geometry defaults、表示グループ定義
- `src/data/icon-sets/`
  CDNを利用できない場合のoffline icon fallback catalog。生成済みcatalogを初期bundleへ含めるため、Viteのchunk warning baselineは現在のbundle実測値に合わせる
- `src/lib/keycap-fonts.js`
  legend font の選択肢と style 解決を UI / export / import で共有する

プロジェクト・設計・配置の各セグメント内では、表示中の DOM を維持し、状態が変わった要素に差分を反映します。キーキャップや配置図のキーは ID で対応付けます。カラム全体の切り替えアニメーションはセグメント移動時に限り、配置のステップ移動はステップバーと移動先のカードで表現します。UI と WebMCP の共通処理から同じ表示更新を使います。

### 編集中の単体プレビュー

数値入力やスライダーのドラッグでは入力ごとに寸法を確定し、次の画面フレームに最新の値をまとめて数値欄・スライダー・u換算に反映します。単体モデルの再生成は最後の形状変更から450 ms後に開始します。

形状の入力欄にフォーカスすると、現在の向きと倍率から約0.45秒でその部位に合わせます。横幅・奥行きは真上に近い向きで少し引いて外形を表示し、印字は対象の面、ステムは裏面を拡大します。上面のくぼみや肩の丸みは斜め上、肉厚は斜め下から確認できます。四隅の丸みを個別に調整するときは、その角が手前になる向きに回ります。倍率は画面サイズごとの初期視点を基準にします。移動中に別の項目を選ぶと、その時点の向きから新しい面へ移ります。ドラッグやズームを始めると自動回転は止まります。端末で「視差効果を減らす」など動きを抑える設定が有効な場合は即座に向きを合わせます。フォーカスを移さずにスライダーをホイールで編集した場合も、その項目の初回に向きを合わせます。同じ寸法の数値欄・スライダー・U単位欄は一つの編集項目として扱います。次の項目を選ぶまで、手動回転やズームは連続入力・モデル再生成を通じて保持されます。名称と1uの基準は形状上の部位を持たないため、現在の視点で編集できます。

### UIの配色

明示的な指定がなくても両テーマに対応し、警告、危険操作、入力、フォーカス、影、アイコンまで同じpaletteから参照します。1色だけ指定されたときもtheme tokenのlight / darkの組として扱います。テーマ切り替えは表示だけを変更し、キーキャップの部品色や保存・exportする製造色は維持します。実装・検証の正本は [配色とテーマの規約](../../CONTRIBUTING.md#uiの配色とテーマを維持する実装規約) です。

### OpenSCAD 実行

- `src/lib/openscad-client.js`
  Web Worker 起動の薄いクライアント
- `src/openscad-worker.js`
  bundled runtime を使って OpenSCAD ジョブを実行する worker
- `public/vendor/openscad/`
  同梱している OpenSCAD WASM ランタイム

### SCAD ブリッジ

- `src/lib/keycap-scad-bundle.js`
  SCAD ファイル群、フォント、wrapper SCAD を runtime へ渡す橋渡し
- `scad/base/keycap.scad`
  キーキャップ全体のエントリポイント
- `scad/modules/`
  shell、legend、stem、homing bar などの再利用形状
- `scad/presets/`
  SCAD 固有の nominal constant や sample 用 parameter set

### プレビューと export

- `src/lib/off-parser.js`
  OFF メッシュを JS で扱うためのパーサ
- `src/lib/preview-scene.js`
  Three.js による preview 表示
- `src/lib/export-3mf.js`
  OFF メッシュ群から 3MF パッケージを生成
- `src/lib/export-step.js`
  単一形状の OFF メッシュから STEP AP214 faceted B-rep を生成
- `public/assets/j-stem-lp01/`
  J-STEM-LP01 の公式 STEP と、参照 preview 用の公式 STEP 由来 OFF メッシュ

## データの流れ

1. `src/main.js` で UI 入力を state に保持する
2. `src/lib/keycap-scad-bundle.js` が `user_*` 定義を含む wrapper SCAD を生成する
3. worker が bundled OpenSCAD runtime で SCAD を実行する
4. preview では OFF を解析して Three.js 表示に渡す
5. J-STEM-LP01 選択時の preview では、公式 STEP 由来 OFF を色選択付きの位置合わせ参照として追加する
6. export では OFF を part ごとに集めて 3MF を生成するか、単一形状の OFF から STEP を生成するか、OpenSCAD runtime から単一 STL を生成する。編集データ JSON は state から生成する
7. project では複数の編集データ JSON と preview 画像を `KeycapMaker.json` manifest で束ねる
8. import ではプロジェクトディレクトリ、保存済みの編集データ JSON、または sparse な互換入力 JSON を読み込み、defaults とマージして state を復元する

### Mermaid で見る全体フロー

```mermaid
flowchart LR
  screen["画面 / src/main.js"] --> state["editor state"]
  shapeJson["shape JSON / src/data/keycap-shapes/*.json"] --> state
  state --> editorJson["編集データ JSON"]
  state --> projectJson["プロジェクト / KeycapMaker.json + keycaps/"]
  state --> bridge["SCAD bridge / src/lib/keycap-scad-bundle.js"]
  shapeJson --> bridge
  bridge --> wrapper["wrapper SCAD / user_*"]
  scadAssets["SCAD assets / scad/base + scad/modules"] --> wrapper
  wrapper --> worker["Worker / src/openscad-worker.js"]
  worker --> wasm["OpenSCAD WASM runtime"]
  wasm --> off["OFF meshes"]
  officialStep["Official J-STEM STEP / derived OFF"] --> preview
  off --> preview["Three.js preview"]
  off --> export3mf["3MF export"]
  off --> exportStep["single-shape STEP export"]
  wasm --> exportStl["single-material STL export"]
```

## 現在のユーザー向け出力

- `3MF`
  body / rim / homing / キートップ legend / sidewall legend の各メッシュを part object として保持し、components 親 object にまとめる
- `STEP`
  `single_material_shape` 由来の単一形状を STEP AP214 faceted B-rep として保存する。色、legend、part 分離は含めない
- `STL`
  オプション扱いの単色形状出力。色と legend は含めず、単一メッシュとして保存する
- `編集データ JSON`
  UI 状態を保存し、あとで再読み込みするためのフォーマット
- `プロジェクト`
  複数の編集データ JSON と preview 画像を `KeycapMaker.json` manifest で束ねるディレクトリ形式

## 現時点の実装制約

- legend はキートップ上の中央 / 右上 / 右下 / 左上 / 左下と sidewall front / back / left / right の固定モデル
- キートップ legend の露出面は top dish 前提
- sidewall legend は各側面の中央基準面の傾きに合わせて配置し、壁の内側面まで自動で埋め込む。角丸や JIS Enter の欠き込み面へは自動追従しない
- variable font の native style は使えるが、italic / slanted は font 側に実データがない限り出せない
- 3MF の色情報は付与しているが、スライサー互換性は別途手動確認が必要
- J-STEM-LP01公式CADと派生OFFは公式配布物との同一性を確認済み。個別ライセンス名は未提示だが、公式配布、製品の性質、および機能追加告知に対するJezailFunder Japanの反応を根拠に掲載・再配布を継続する。異議申立て時の取り下げ方針を含む判断詳細は第三者ライセンス文書を参照する

## 関連資料

- [scad-and-export.md](scad-and-export.md)
- [project-data.md](project-data.md)
- [keyboard-layout.md](keyboard-layout.md)
- [webmcp.md](webmcp.md)
- [../../CONTRIBUTING.md](../../CONTRIBUTING.md)
- [../guide/manual-verification.md](../guide/manual-verification.md)
- [../third-party-licenses.md](../third-party-licenses.md)
- [../backlog/legend-extensibility-todo.md](../backlog/legend-extensibility-todo.md)

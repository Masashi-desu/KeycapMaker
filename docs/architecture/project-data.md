# プロジェクトデータ仕様

## 目的

プロジェクトは、編集中のキーキャップを複数まとめて保持する作業単位です。単体の編集データ JSON は現在表示しているキーキャップだけを復元する形式であり、プロジェクトはその JSON とプレビュー画像を束ねるディレクトリ形式として扱います。

## ディレクトリ構成

プロジェクトは次の構成を正とします。

```text
プロジェクト名/
├── KeycapMaker.json
├── keycaps/
│   └── <キーキャップ名>/
│       ├── <キーキャップ名>.json
│       ├── <キーキャップ名>.3mf
│       └── <キーキャップ名>.png または <キーキャップ名>.svg
└── common/
    └── keyboard.3mf（配置済みキーがある場合）
```

- `KeycapMaker.json`
  プロジェクト manifest。公開アプリのURLと開き方、プロジェクト名、キーキャップ一覧、現在選択中のキーキャップ ID、各キーキャップの JSON / preview path を保持します。
- `keycaps/<キーキャップ名>/*.json`
  既存の編集再開用 JSON と同じ canonical editor data です。
- `keycaps/<キーキャップ名>/*.(png|svg|webp|jpg)`
  プロジェクトセグメントの一覧に表示するプレビュー画像です。通常は現在の Three.js preview を縮小した PNG を保存し、preview が取得できない場合は SVG placeholder を保存します。placeholderは透明な背景に部品の実色を描き、背景と名称表示は一覧カードのtheme tokenに任せます。保存済み画像そのものはテーマ切り替えで書き換えません。
- `keycaps/<キーキャップ名>/*.3mf`
  各キーキャップの印刷用 3MF です。プロジェクト保存時に各 `keycaps/<キーキャップ名>/*.json` の編集値から生成し、ZIP に同梱します。
- `common/keyboard.3mf`
  配置済みキーを、位置・色・確定した分割グループを保持してまとめた印刷用3MFです。配置または割り当てがない場合は格納しません。未割り当て位置のガイド面は含めません。

キーキャップ名はファイル名として使える文字へ正規化します。同名、大文字小文字だけが異なる名前、Unicode正規化後に同じ名前になる場合は、後続のディレクトリに `-2`、`-3` 等を付けて区別します。キーキャップID・表示名・割り当ては変更しません。

## Manifest

`KeycapMaker.json` の現在の schema は次の形です。

```json
{
  "kind": "keycap-maker/project",
  "schemaVersion": 1,
  "name": "My Project",
  "editorUrl": "https://masashi-desu.github.io/KeycapMaker/",
  "editInstructions": "KeycapMakerはキーキャップの形状・印字・キーボード配置を編集するWebアプリです。editorUrlを開き、このプロジェクトのZIPまたはKeycapMaker.jsonを含むフォルダーを画面にドロップしてください。編集後は「プロジェクト」タブの「プロジェクトを保存」からZIPを書き出せます。",
  "savedAt": "2026-04-30T00:00:00.000Z",
  "activeKeycapId": "keycap-...",
  "keycaps": [
    {
      "id": "keycap-...",
      "name": "Esc",
      "jsonPath": "keycaps/Esc/Esc.json",
      "previewPath": "keycaps/Esc/Esc.png",
      "threeMfPath": "keycaps/Esc/Esc.3mf",
      "displayOrder": 0,
      "previewViewState": {
        "direction": [0.62, 0.52, 0.58],
        "distanceScale": 2.3,
        "targetScale": [0, 0, 0],
        "viewOffsetRatio": [0, 0]
      }
    }
  ]
}
```

ルール:

- `kind` は `keycap-maker/project` 固定です。
- `schemaVersion` は `1` です。互換性のない変更を入れる場合だけ更新します。キーボード配置、保存ディレクトリ構成、編集案内は互換拡張です。
- `editorUrl` と `editInstructions` はファイルを見た人やエージェント向けの案内です。保存時に公開アプリのURLと、用途・読込・保存手順を出力します。読込時はこの2項目を無視し、案内のない旧プロジェクトにも次回の保存で追加します。`editorUrl` は [index.html](../../index.html) のcanonical URLと揃えます。
- `jsonPath`、`previewPath`、`threeMfPath` はプロジェクトディレクトリからの相対パスです。
- キーキャップ名を変更した場合、`jsonPath`、`previewPath`、`threeMfPath` は現在の保存名に追従します。
- `displayOrder` はプロジェクトセグメントの表示順です。保存時は現在の一覧順に 0 始まりで振り直します。
- `previewViewState` は一覧用 preview を撮影したときのカメラ方向、距離、表示オフセットです。省略可能です。編集対象の面に合わせた後の視点は `upAxis: "z"` を含みます。カメラ方向はモデル座標で保存し、初回の自動回転の途中で撮影した視点には、その時点のモデルのX軸回転角（ラジアン）を `modelRotationX` に保存します。どちらもない既存の視点は従来のY軸を上にして復元します。
- キーキャップ本体の編集値は manifest に複製せず、各 `keycaps/<キーキャップ名>/*.json` を正とします。
- `activeKeycapId` が存在する場合は読み込み直後の現在キーキャップとして使います。存在しない場合は一覧の先頭を使います。
- プロジェクトは常に1件以上のキーキャップを持ちます。初期表示時は現在の編集値から最初のキーキャップを作成して active にし、0件のプロジェクトを読み込んだ場合も同様に1件を補完します。最後の1件は削除できません。

## キーボード配置

manifest の省略可能な `keyboard` に正規化済みの物理レイアウトを、`placements` に配置先とキーキャップの対応を保存します。配置のない既存プロジェクトも読み込めます。GitHub や元ファイルへ再接続せず ZIP だけで復元できます。

`keyboard.groups` は構造から確定した分割グループの `id` / `name` / 出典 `source`、任意の `side`（`left` / `right`）を保持します。キーの `groupId` はこのIDまたは所属不明を示す `null` です。旧projectにこの情報がない場合は空のgroupsとnullを補い、座標から補完しません。詳細は [分割所属](keyboard-layout.md#分割所属) を参照してください。配置全体の3MFは配置パネルから単独ダウンロードでき、project ZIPにも `common/keyboard.3mf` として同梱します。個別3MFは各キーキャップのディレクトリに格納します。

- `keyboard`: `kind = keycap-maker/keyboard`、`schemaVersion = 1`、名称、レイアウト名、`pitchMm`、出典（format / path / URL）、キー一覧、外形の線分、読み込み注意事項。
- キー: `id`、`label`、U 単位の左上 `x / y` と寸法 `w / h`、時計回り角度 `r`、回転原点 `rx / ry`。必要に応じて matrix 座標と ISO Enter 等の補助矩形を持ちます。
- `placements`: `slotId`、`keycapId`、mm 単位の `offsetX / offsetY / z`、度単位の `rotation`。位置はキー中心を回転させてから mm へ換算し、補正を足します。一つの位置には一つのキーキャップを割り当て、同じキーキャップは複数の位置に使えます。
- 存在しないキーキャップや位置への割り当ては除去します。配置定義の差し替え・レイアウト変更では割り当てをリセットし、キーキャップ本体は保持します。
- 1u の換算基準は既定 19.05 mm で、配置 UI では固定表示します。QMK / KLE / ZMK 等から取り込む値はファイルの設定値ではなくこの既定値です。保存済み project / 正規化配置の `pitchMm` はそのまま復元し、単体編集 UI の 1u 表示換算とは独立させます。KiCad の実寸も維持します。

[読み込み形式と制約](keyboard-layout.md)も参照してください。

## UI 動作

セグメントコントロールの一番左に `プロジェクト` を置きます。プロジェクトセグメントは次を持ちます。

- プロジェクト名
- キーキャップ一覧
  - preview 画像とキーキャップ名を表示する
  - 押下したキーキャップを現在の編集対象へ入れ替える
  - 表示順を持ち、順序ハンドルを掴むドラッグ & ドロップで並び替えられる。ドラッグ中は drop 前に一覧順を即時更新し、既存カードは移動アニメーションで詰める。各カードの順序番号は drag 開始時点の値を保持し、drop / cancel 後に最終順へ更新する
  - 個別の書き出しボタンから JSON / 3MF / STEP / STL の選択オーバーレイを開く
  - 編集中のキーキャップのコピーを追加する
- プロジェクトを保存

プロジェクト一覧から選択したキーキャップを編集した場合、その active keycap の JSON はプロジェクト内で追従します。単体 JSON をドラッグして読み込んだ場合は、読み込んだ内容をキーキャップ一覧へ新規追加し、そのキーキャップを active keycap にします。読み込み済みプロジェクトの既存一覧は保持します。

一覧用 preview は撮影時の `previewViewState` を保持します。active keycap のパラメータ変更による preview 再生成が完了したときだけ、同じ `previewViewState` でその1件の一覧画像を再撮影します。現在操作中のカメラ状態へ戻してから描画を続けるため、撮影角度そのものは変更しません。非 active keycap の画像更新は並列実行しません。

別のキーキャップを選択すると、そのキーを撮影した角度と倍率で単体プレビューを開きます。撮影時の視点が未保存なら、切り替え前の視点を引き継ぎます。同じキーを選び直した場合は、現在操作中の視点を維持します。

従来の書き出しセグメントは持たず、ユーザー向けの JSON / 3MF / STEP / STL 書き出しはプロジェクト内キーキャップの個別オーバーレイから実行します。

## ドラッグ & ドロップ

ドロップされた item がディレクトリの場合:

1. `KeycapMaker.json` を探す
2. manifest を検証する
3. manifest の `jsonPath` を解決し、既存の編集データ JSON と同じ parser で読み込む
4. `previewPath` の画像を一覧表示用に読み込む
5. active keycap または先頭の keycap を現在の編集対象にする

ドロップされた item が JSON ファイルの場合:

- 編集データ JSON として読み込み、現在の編集値へ反映します。
- 読み込んだ内容をキーキャップ一覧へ追加し、追加したキーキャップを現在の編集対象にします。
- すでにプロジェクトを読み込んでいる場合も、既存のプロジェクト一覧は保持します。
- 現在の形状へ bind できないパラメータが含まれている場合も、元 JSON の該当フィールドは project keycap の `editorDataPayload` に保持します。該当キーキャップを active にした時点で JSON 読み込みレポートを再計算して表示し、レポート内の `×` からその path を JSON から削除できます。

## 保存

プロジェクト保存は常に ZIP ダウンロードとして扱います。ZIP の最上位にプロジェクト名のフォルダーを作り、その直下に `KeycapMaker.json`、キーキャップ別の `keycaps/`、配置全体を収める `common/` を格納します。各キーキャップについて、編集再開用 JSON、一覧用 preview、印刷用 3MF を同じディレクトリへ格納します。配置済みキーがあれば、同じproject snapshotと個別出力のmeshを使って配置全体3MFも生成します。生成やキャンセルで失敗した場合は部分ZIPをダウンロードしません。

ディレクトリへの直接書き込みは行いません。GitHub Pages 上の静的配信アプリとして、保存時のブラウザ差分や File System Access API の権限差分を避けるためです。

保存済み ZIP はドラッグ & ドロップで直接読み込めます。読み込み時は archive 内から `KeycapMaker.json` を探し、manifest の相対パスを解決してプロジェクトとして復元します。ディレクトリdrop、ファイル一覧dropも同じ相対パスを使うため、旧形式の `keycaps/*.json` と `3mf/*.3mf` を持つプロジェクトも読み込めます。旧形式の読み込みだけではパスを書き換えず、次の保存時に新しい構成へ揃えます。個別・全体3MFは編集値から生成した派生ファイルなので、読み込み時の復元入力には使いません。拡張子は `.zip` と、誤って `.zlp` になったファイル名も受け付けます。

## 実装位置

- `src/lib/project-data.js`
  project manifest、path、preview placeholder、project keycap entry の正規化。
- `src/main.js`
  プロジェクトセグメント UI、ディレクトリ / ZIP drag & drop、ZIP 保存。
- `test/project-data.test.js`
  manifest round-trip、path 正規化、preview data URL、非プロジェクト JSON の拒否を確認する。
- `src/lib/keyboard-layout.js`: 物理レイアウトの解析・正規化、配置変換。
- `src/lib/keyboard-import.js`: ローカル参照ファイル、GitHub URL の解決と候補探索。
- `src/lib/keyboard-ui.js`: 配置先と割り当ての UI。
- `src/lib/keyboard-preview.js`: キーボード全体表示用の配置とガイド面。
- `test/keyboard-layout.test.js`: 各形式、依存定義、座標変換、GitHub 探索と project 保存互換性。

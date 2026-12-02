# KeycapMaker

![KeycapMaker — Let's make custom keycaps.](public/og-image.png)

KeycapMakerは、キーキャップの形状、印字、homing、stemをブラウザで調整し、製造・編集用データを書き出すクライアントサイドWebアプリです。

公開版は [GitHub Pages](https://masashi-desu.github.io/KeycapMaker/) から利用できます。サーバーへのインストールやアカウント登録は不要です。

## 公開物の構成

- ブラウザ内のOpenSCAD WebAssemblyでキーキャップ形状を生成する
- Three.js previewで形状と部品の配置を確認する
- キーボードの配置ファイルや公開GitHubリポジトリを読み込み、キーキャップを割り当てて全体の配置を確認・project保存する（[対応形式](docs/architecture/keyboard-layout.md)）
- body、top-hat、rim、homing、legendを用途に応じて別体積として扱う
- 印刷向け `3MF`、CAD交換向け `STEP`、単色形状向け `STL`、編集再開向け `JSON`、複数キーを束ねるproject ZIPを書き出す
- bundled font、icon provider、公式CAD由来の参照meshを静的資源として配信する
- WebMCP対応ブラウザのエージェントから編集・project・keyboard割当・exportを実行できる（[利用ガイド](docs/guide/webmcp.md)）

## 開発・保守

- [開発・貢献規約](CONTRIBUTING.md)
- [IconYardで画面アイコンを更新する](CONTRIBUTING.md#画面アイコンの更新)
- [Open Graph画像の再生成](docs/guide/open-graph.md)
- [文書案内](docs/README.md)
- [アプリ全体像](docs/architecture/overview.md)
- [SCAD / export契約](docs/architecture/scad-and-export.md)
- [プロジェクトフォルダーを更新する](docs/guide/project-folders.md)
- [プロジェクトデータ仕様](docs/architecture/project-data.md)
- [リポジトリに置いたキーキャッププロジェクトを更新する](docs/guide/webmcp.md#リポジトリに置いたプロジェクトを更新する)
- [WebMCP操作契約](docs/architecture/webmcp.md)

## 第三者資源

利用中のruntime、npmの直接・間接依存、platform optional package、vendored code、Web font、icon、CAD資源とライセンス本文は、[第三者コンポーネントとライセンス](docs/third-party-licenses.md)に一覧化しています。

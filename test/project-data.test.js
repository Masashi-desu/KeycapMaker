import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { createDefaultKeycapParams } from "../src/data/keycap-shape-registry.js";
import {
  DEFAULT_PROJECT_NAME,
  PROJECT_DATA_KIND,
  PROJECT_DATA_SCHEMA_VERSION,
  assignProjectKeycapDisplayOrder,
  createEditableProjectKeycaps,
  createEmptyProjectState,
  createProjectKeycapEntriesForSave,
  createProjectKeycapEntry,
  createProjectManifest,
  createProjectPreviewPlaceholderDataUrl,
  createProjectStateWithActiveKeycap,
  findProjectManifestPath,
  getProjectAssetMimeType,
  getProjectPreviewImageExtension,
  isProjectManifestPayload,
  isProjectArchiveFileName,
  normalizeProjectAssetPath,
  normalizeProjectName,
  normalizeProjectPreviewViewState,
  parseProjectManifest,
  materializeProjectVariant,
  resolveProjectVariantParams,
} from "../src/lib/project-data.js";

test("バリエーションは上書き値を保持し、親の現在値から適用値と書き出し用JSONを求める", () => {
  const makeParent = (keyWidth) => createProjectKeycapEntry({ keyWidth, legendText: "P" }, { id: "parent" });
  const child = createProjectKeycapEntry({ name: "Variant", legendText: "C" }, {
    id: "child", parentKeycapId: "parent", parameterOverrides: { legendText: "C", topCornerRadius: 6 },
    previewImageDataUrl: "data:image/png;base64,AA==",
  });
  const parent = makeParent(8);
  const { keycaps: [variant], hasStaleAssets } = createEditableProjectKeycaps([child, parent]);
  assert.equal(hasStaleAssets, true);
  assert.equal(Object.hasOwn(variant, "params"), false);
  assert.equal(Object.hasOwn(variant, "editorDataPayload"), false);
  const narrow = resolveProjectVariantParams(variant, parent.params);
  assert.equal(narrow.keyWidth, 8);
  assert.equal(narrow.legendText, "C");
  assert.ok(narrow.topCornerRadius < 6);
  assert.match(variant.previewPath, /\.svg$/);
  const wideParent = makeParent(24);
  const wide = materializeProjectVariant(variant, resolveProjectVariantParams(variant, wideParent.params));
  assert.equal(wide.params.topCornerRadius, 6);
  assert.equal(wide.editorDataPayload.params.keyWidth, 24);
  assert.equal(wide.params.name, "Variant");
  const saved = createProjectKeycapEntriesForSave([wide, wideParent]);
  const restored = parseProjectManifest(createProjectManifest({ keycaps: saved })).keycaps;
  assert.equal(restored[0].parentKeycapId, "parent");
  assert.deepEqual(restored[0].parameterOverrides, { legendText: "C", topCornerRadius: 6 });
  assert.equal(restored[1].parentKeycapId, undefined);
});

test("親が存在しない、親が子である、上書き値が不正なマニフェストの位置を返す", () => {
  const manifest = createProjectManifest({ keycaps: [
    createProjectKeycapEntry({}, { id: "parent" }),
    createProjectKeycapEntry({ name: "Child" }, { id: "child", parentKeycapId: "parent" }),
  ] });
  for (const [patch, field] of [
    [{ parentKeycapId: "missing" }, "parentKeycapId"],
    [{ parentKeycapId: "child" }, "parentKeycapId"],
    [{ parameterOverrides: { shapeProfile: "jis-enter" } }, "parameterOverrides/shapeProfile"],
    [{ parameterOverrides: { keyWidth: "24" } }, "parameterOverrides/keyWidth"],
  ]) {
    assert.throws(() => parseProjectManifest({ ...manifest, keycaps: [
      manifest.keycaps[0], { ...manifest.keycaps[1], ...patch },
    ] }), { itemPath: `/keycaps/1/${field}` });
  }
});

test("プロジェクト名とプロジェクト内パスをファイル保存向けに正規化する", () => {
  assert.equal(normalizeProjectName("  My/Project?.json  "), "My-Project-");
  assert.equal(normalizeProjectName(""), DEFAULT_PROJECT_NAME);
  assert.equal(normalizeProjectAssetPath("\\keycaps\\esc.json"), "keycaps/esc.json");
  assert.equal(normalizeProjectAssetPath("../outside.json", "fallback.json"), "fallback.json");
});

test("現在のキーキャップからプロジェクト内キーキャップ定義を作る", () => {
  const params = {
    ...createDefaultKeycapParams("custom-shell"),
    name: "ESC",
    legendText: "Esc",
  };
  const entry = createProjectKeycapEntry(params, {
    id: "keycap-test",
    previewImageDataUrl: "data:image/png;base64,AA==",
    previewViewState: {
      direction: [1, 2, 3],
      distanceScale: 4,
      targetScale: [0, 0, 0],
      viewOffsetRatio: [0.1, -0.2],
    },
  });

  assert.equal(entry.id, "keycap-test");
  assert.equal(entry.name, "ESC");
  assert.equal(entry.jsonPath, "keycaps/ESC/ESC.json");
  assert.equal(entry.previewPath, "keycaps/ESC/ESC.png");
  assert.equal(entry.threeMfPath, "keycaps/ESC/ESC.3mf");
  assert.equal(entry.displayOrder, 0);
  assert.equal(entry.params.name, "ESC");
  assert.equal(entry.editorDataPayload.params.legendText, "Esc");
  assert.deepEqual(entry.previewViewState, {
    direction: [1, 2, 3],
    distanceScale: 4,
    targetScale: [0, 0, 0],
    viewOffsetRatio: [0.1, -0.2],
  });
});

test("視点の移動途中で撮影したサムネイルの傾きを復元する", () => {
  const view = { direction: [0, -1, 0], distanceScale: 3 };
  assert.equal(normalizeProjectPreviewViewState({ ...view, modelRotationX: -0.4 }).modelRotationX, -0.4);
  for (const modelRotationX of [undefined, null, NaN, 1, -2]) {
    assert.equal(normalizeProjectPreviewViewState({ ...view, modelRotationX }).modelRotationX, undefined);
  }
});

test("プロジェクトが空の場合はキーキャップを1件作成して active にする", () => {
  const params = {
    ...createDefaultKeycapParams("custom-shell"),
    name: "Initial",
  };
  const project = createProjectStateWithActiveKeycap({
    fallbackKeycapParams: params,
  });

  assert.equal(project.keycaps.length, 1);
  assert.equal(project.keycaps[0].name, "Initial");
  assert.equal(project.activeKeycapId, project.keycaps[0].id);
});

test("プロジェクトにキーキャップがある場合は先頭を active の fallback にする", () => {
  const params = createDefaultKeycapParams("custom-shell");
  const laterEntry = createProjectKeycapEntry(params, {
    id: "keycap-later",
    displayOrder: 2,
  });
  const firstEntry = createProjectKeycapEntry(params, {
    id: "keycap-first",
    displayOrder: 1,
  });
  const project = createProjectStateWithActiveKeycap({
    keycaps: [laterEntry, firstEntry],
    activeKeycapId: "keycap-missing",
  });

  assert.deepEqual(project.keycaps.map((entry) => entry.id), ["keycap-first", "keycap-later"]);
  assert.equal(project.activeKeycapId, "keycap-first");
});

test("プロジェクト manifest を作成し、読み戻せる", () => {
  const params = {
    ...createDefaultKeycapParams("typewriter"),
    name: "A",
  };
  const entry = createProjectKeycapEntry(params, {
    id: "keycap-a",
    previewImageDataUrl: "data:image/svg+xml;charset=utf-8,%3Csvg%2F%3E",
    previewViewState: {
      upAxis: "z",
      direction: [0.5, 0.5, 0.7],
      distanceScale: 3.2,
      targetScale: [0, 0, 0],
      viewOffsetRatio: [0, 0.12],
    },
  });
  const project = createEmptyProjectState({
    name: "Demo Project",
    keycaps: [entry],
    activeKeycapId: "keycap-a",
  });
  const manifest = createProjectManifest(project, "2026-04-30T00:00:00.000Z");
  const parsed = parseProjectManifest(manifest);

  assert.equal(manifest.kind, PROJECT_DATA_KIND);
  assert.equal(manifest.schemaVersion, PROJECT_DATA_SCHEMA_VERSION);
  assert.equal(manifest.savedAt, "2026-04-30T00:00:00.000Z");
  assert.equal(isProjectManifestPayload(manifest), true);
  assert.deepEqual(parsed.keycaps, manifest.keycaps);
  assert.equal(manifest.keycaps[0].displayOrder, 0);
  assert.equal(parsed.keycaps[0].previewViewState.upAxis, "z");
  assert.deepEqual(parsed.keycaps[0].previewViewState, entry.previewViewState);
  assert.equal(parsed.activeKeycapId, "keycap-a");
});

test("プロジェクト保存時は公開エディターへの案内を出力し、読み込んだ案内は編集状態に使わない", () => {
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const canonicalUrl = html.match(/<link rel="canonical" href="([^"]+)"/u)?.[1];
  assert.ok(canonicalUrl);

  const manifest = createProjectManifest(createProjectStateWithActiveKeycap());
  assert.equal(manifest.editorUrl, canonicalUrl);
  assert.match(manifest.editInstructions, /KeycapMaker\.json.*プロジェクトをZIPで保存/u);

  const imported = parseProjectManifest({ ...manifest, editorUrl: "https://example.com/", editInstructions: null });
  assert.deepEqual(imported, parseProjectManifest(manifest));
  assert.equal(createProjectManifest(imported).editorUrl, canonicalUrl);
});

test("キーキャップの表示順を displayOrder で保持し、一覧順に振り直す", () => {
  const params = createDefaultKeycapParams("custom-shell");
  const entryA = createProjectKeycapEntry({ ...params, name: "A" }, {
    id: "keycap-a",
    displayOrder: 10,
  });
  const entryB = createProjectKeycapEntry({ ...params, name: "B" }, {
    id: "keycap-b",
    displayOrder: 5,
  });
  const project = createEmptyProjectState({
    name: "Ordered Project",
    keycaps: [entryA, entryB],
  });
  const manifest = createProjectManifest({
    ...project,
    keycaps: assignProjectKeycapDisplayOrder([entryA, entryB]),
  }, "2026-04-30T00:00:00.000Z");
  const parsed = parseProjectManifest({
    ...manifest,
    keycaps: [
      { ...manifest.keycaps[0], displayOrder: 1 },
      { ...manifest.keycaps[1], displayOrder: 0 },
    ],
  });

  assert.deepEqual(project.keycaps.map((entry) => entry.id), ["keycap-b", "keycap-a"]);
  assert.deepEqual(project.keycaps.map((entry) => entry.displayOrder), [0, 1]);
  assert.deepEqual(manifest.keycaps.map((entry) => entry.displayOrder), [0, 1]);
  assert.deepEqual(parsed.keycaps.map((entry) => entry.id), ["keycap-b", "keycap-a"]);
  assert.deepEqual(parsed.keycaps.map((entry) => entry.displayOrder), [0, 1]);
});

test("プロジェクト保存前のキーキャップ定義は現在の一覧順で正規化する", () => {
  const params = createDefaultKeycapParams("custom-shell");
  const entries = [
    createProjectKeycapEntry({ ...params, name: "First" }, {
      id: "keycap-first",
      displayOrder: 7,
      threeMfPath: "keycaps/First-first.3mf",
      previewImageDataUrl: "data:image/png;base64,AA==",
      previewViewState: {
        direction: [1, 0, 0],
        distanceScale: 2,
        targetScale: [0, 0, 0],
        viewOffsetRatio: [0, 0],
      },
    }),
    createProjectKeycapEntry({ ...params, name: "Second" }, {
      id: "keycap-second",
      displayOrder: 3,
      previewImageDataUrl: "data:image/png;base64,BB==",
      previewViewState: {
        direction: [0, 1, 0],
        distanceScale: 3,
        targetScale: [0, 0, 0],
        viewOffsetRatio: [0.1, 0.2],
      },
    }),
  ];

  const normalized = createProjectKeycapEntriesForSave(entries);

  assert.deepEqual(normalized.map((entry) => entry.id), ["keycap-first", "keycap-second"]);
  assert.deepEqual(normalized.map((entry) => entry.displayOrder), [0, 1]);
  assert.deepEqual(normalized.map((entry) => entry.previewViewState?.direction), [[1, 0, 0], [0, 1, 0]]);
  assert.deepEqual(normalized.map((entry) => entry.threeMfPath), ["keycaps/First/First.3mf", "keycaps/Second/Second.3mf"]);
  assert.deepEqual(normalized.map((entry) => entry.editorDataPayload.params.name), ["First", "Second"]);
});

test("プロジェクト保存前に名称変更済みキーキャップの asset path を現在名へ同期する", () => {
  const params = createDefaultKeycapParams("custom-shell");
  const renamedEntry = createProjectKeycapEntry({ ...params, name: "Renamed" }, {
    id: "keycap-sync",
    jsonPath: "keycaps/Original-sync.json",
    previewPath: "keycaps/Original-sync.png",
    threeMfPath: "3mf/Original-sync.3mf",
    previewImageDataUrl: "data:image/png;base64,AA==",
  });

  const [normalized] = createProjectKeycapEntriesForSave([renamedEntry]);

  assert.equal(normalized.name, "Renamed");
  assert.equal(normalized.jsonPath, "keycaps/Renamed/Renamed.json");
  assert.equal(normalized.previewPath, "keycaps/Renamed/Renamed.png");
  assert.equal(normalized.threeMfPath, "keycaps/Renamed/Renamed.3mf");
  assert.equal(normalized.editorDataPayload.params.name, "Renamed");
});

test("過去保存の stale asset path を持つプロジェクトも読み込み後の保存で現在名へ同期する", () => {
  const params = createDefaultKeycapParams("custom-shell");
  const currentEntry = createProjectKeycapEntry({ ...params, name: "Renamed" }, {
    id: "keycap-legacy",
    previewImageDataUrl: "data:image/png;base64,AA==",
  });
  const legacyEntry = createProjectKeycapEntry({}, {
    manifestEntry: {
      id: "keycap-legacy",
      name: "Renamed",
      jsonPath: "keycaps/Original-legacy.json",
      previewPath: "keycaps/Original-legacy.png",
      threeMfPath: "3mf/Original-legacy.3mf",
    },
    editorDataPayload: currentEntry.editorDataPayload,
    previewImageDataUrl: "data:image/png;base64,AA==",
  });

  assert.equal(legacyEntry.name, "Renamed");
  assert.equal(legacyEntry.jsonPath, "keycaps/Original-legacy.json");
  assert.equal(legacyEntry.params.name, "Renamed");

  const [normalized] = createProjectKeycapEntriesForSave([legacyEntry]);

  assert.equal(normalized.jsonPath, "keycaps/Renamed/Renamed.json");
  assert.equal(normalized.previewPath, "keycaps/Renamed/Renamed.png");
  assert.equal(normalized.threeMfPath, "keycaps/Renamed/Renamed.3mf");
});

test("プロジェクト manifest 以外の JSON は拒否する", () => {
  assert.equal(isProjectManifestPayload({ kind: "keycap-maker/editor-params" }), false);
  assert.throws(
    () => parseProjectManifest({ kind: "keycap-maker/editor-params", schemaVersion: 5 }),
    /プロジェクト JSON/,
  );
});

test("保存時の同名・正規化後の同名ディレクトリを区別し、すべてのデータを保持する", () => {
  const names = ["Esc", "Esc", "esc", "Esc-2", "A/B", "A:B", "é", "e\u0301"];
  const entries = names.map((name, index) => createProjectKeycapEntry({
    ...createDefaultKeycapParams("custom-shell"), name, keyWidth: 18 + index,
  }, { id: `keycap-${index}` }));
  const saved = createProjectKeycapEntriesForSave(entries);
  const folders = saved.map((entry) => entry.jsonPath.split("/")[1]);
  assert.deepEqual(folders, ["Esc", "Esc-2", "esc-3", "Esc-2-2", "A-B", "A-B-2", "é", "e\u0301-2"]);
  assert.equal(new Set(folders.map((name) => name.normalize("NFC").toLowerCase())).size, names.length);
  for (const [index, entry] of saved.entries()) {
    for (const path of [entry.jsonPath, entry.previewPath, entry.threeMfPath]) {
      assert.equal(path.slice(0, path.lastIndexOf("/")), `keycaps/${folders[index]}`);
    }
    assert.equal(entry.params.keyWidth, 18 + index);
    assert.equal(entry.id, entries[index].id);
  }
  assert.deepEqual(parseProjectManifest(createProjectManifest({ keycaps: saved })).keycaps,
    createProjectManifest({ keycaps: saved }).keycaps.map((entry) => ({ ...entry, previewViewState: null })));
});

test("プレビュー画像 data URL の拡張子を解決し、placeholder は SVG として扱う", () => {
  const placeholder = createProjectPreviewPlaceholderDataUrl({
    name: "あ",
    legendText: "A",
    bodyColor: "#abcdef",
    rimColor: "#123456",
    legendColor: "#654321",
  });

  assert.equal(getProjectPreviewImageExtension("data:image/webp;base64,AA=="), "webp");
  assert.equal(getProjectPreviewImageExtension(placeholder), "svg");
  const svg = decodeURIComponent(placeholder);
  assert.match(svg, /<svg/);
  assert.doesNotMatch(svg, /<rect/); // Let the UI's theme background show through.
  assert.match(svg, /fill="#abcdef" stroke="#123456"/);
  assert.match(svg, /fill="#654321"[^>]*>A<\/text>/);
  assert.doesNotMatch(svg, />あ<\/text>/); // The name belongs to the themed UI card.
});

test("プロジェクト ZIP / ZLP 名と archive 内 manifest path を解決する", () => {
  assert.equal(isProjectArchiveFileName("Demo.zip"), true);
  assert.equal(isProjectArchiveFileName("Demo.zlp"), true);
  assert.equal(isProjectArchiveFileName("Demo.json"), false);
  assert.equal(findProjectManifestPath([
    "__MACOSX/Demo/KeycapMaker.json",
    "Demo/keycaps/A.json",
    "Demo/KeycapMaker.json",
  ]), "Demo/KeycapMaker.json");
});

test("プロジェクト asset の MIME type を path から解決する", () => {
  assert.equal(getProjectAssetMimeType("keycaps/a.png"), "image/png");
  assert.equal(getProjectAssetMimeType("keycaps/a.svg"), "image/svg+xml");
  assert.equal(getProjectAssetMimeType("keycaps/a.json"), "application/json");
  assert.equal(getProjectAssetMimeType("3mf/a.3mf"), "model/3mf");
  assert.equal(getProjectAssetMimeType("keycaps/a.bin"), "application/octet-stream");
});

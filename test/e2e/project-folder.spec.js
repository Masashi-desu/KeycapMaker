import { strToU8, zipSync } from "fflate";
import { test, expect } from "./fixtures.js";
import { createLegacyProjectFixture } from "../support/legacy-project-fixture.js";

function writableProject() {
  const { files, manifest, keycaps } = createLegacyProjectFixture();
  delete manifest.keyboard;
  delete manifest.placements;
  for (const { editorDataPayload, jsonPath, threeMfPath } of keycaps) {
    delete editorDataPayload.params.legacyUnknown;
    files[jsonPath] = strToU8(JSON.stringify(editorDataPayload));
    files[threeMfPath] = strToU8("Existing 3MF fixture");
    files[jsonPath.replace(".json", ".step")] = strToU8("Existing STEP fixture");
  }
  files["KeycapMaker.json"] = strToU8(JSON.stringify(manifest));
  files["cad/keep.txt"] = strToU8("CAD references the STEP paths");
  return { files, manifest };
}

test("UIとWebMCPで同じフォルダーへ保存し、再読込してもCAD用STEPパスが安定する", async ({ editor, webMcp, projectFolder }) => {
  const { files, manifest } = writableProject();
  await editor.open();
  await editor.project.importFiles(files, { directory: true });
  expect((await webMcp.execute("save_project_folder")).error.code).toBe("project_permission_required");
  await editor.project.allowFolderWrites();
  await expect(editor.project.folderSaveButton).toBeEnabled();
  await editor.showDesign();
  await editor.rename("Renamed Esc");
  await editor.project.open();
  const gate = await projectFolder.pauseNextWrite("keycaps/Esc-1.step");
  await editor.project.saveToFolder();
  await gate.wait();
  await editor.project.renameProject("Edited during save");
  const busy = await webMcp.execute("save_project_folder");
  expect(busy.error.code).toBe("busy");
  await gate.resume();
  await expect(editor.project.status).toContainText("保存中の編集は未保存");
  const before = await projectFolder.snapshot();
  expect(JSON.parse(before["KeycapMaker.json"]).name).toBe(manifest.name);
  expect(JSON.parse(before["keycaps/Esc-1.json"]).params.name).toBe("Renamed Esc");
  expect(before["keycaps/Esc-1.step"]).toMatch(/^ISO-10303-21;/);
  expect(before["keycaps/Esc-0.step"]).toBe("Existing STEP fixture");
  expect(before["cad/keep.txt"]).toBe("CAD references the STEP paths");
  expect((await webMcp.execute("get_state")).data.projectFolder.lastSave.stepPaths).toEqual(["keycaps/Esc-1.step"]);
  const result = await webMcp.execute("save_project_folder");
  expect(result).toMatchObject({ ok: true, data: { stepPaths: [], isDirty: false } });
  expect(result.data.updatedPaths).toContain("KeycapMaker.json");

  await editor.project.importFiles({}, { directory: true, reuse: true });
  await expect(editor.project.entry("Renamed Esc")).toBeVisible();
  expect(JSON.parse((await projectFolder.snapshot())["KeycapMaker.json"]).keycaps[1]).toMatchObject({
    jsonPath: "keycaps/Esc-1.json", stepPath: "keycaps/Esc-1.step",
  });
  expect((await webMcp.execute("get_state")).data.project.name).toBe("Edited during save");
  await projectFolder.replace("keycaps/Esc-0.step", "External STEP");
  const conflict = await webMcp.execute("save_project_folder");
  expect(conflict).toMatchObject({ ok: false, error: { code: "project_conflict", details: { paths: ["keycaps/Esc-0.step"] } } });
  await expect(editor.project.conflictPaths).toContainText("keycaps/Esc-0.step");
  expect((await projectFolder.snapshot())["keycaps/Esc-0.step"]).toBe("External STEP");
});

test("保存中に撮り直したサムネイルは次の保存で反映する", async ({ editor, webMcp, projectFolder }) => {
  const { files, manifest } = writableProject();
  const active = manifest.keycaps.find(({ id }) => id === manifest.activeKeycapId);
  await editor.open();
  await editor.project.importFiles(files, { directory: true, writable: true });
  await editor.project.renameProject("Thumbnail update");
  const gate = await projectFolder.pauseNextWrite("KeycapMaker.json");
  await editor.project.saveToFolder();
  await gate.wait();
  await editor.project.recaptureActivePreview();
  await expect(editor.project.status).toContainText("プレビューを再撮影しました");
  await gate.resume();
  await expect(editor.project.status).toContainText("保存中の編集は未保存");
  const captured = JSON.parse((await projectFolder.snapshot())["KeycapMaker.json"]);
  expect(captured.keycaps.find(({ id }) => id === active.id).previewPath).toBe(active.previewPath);

  const result = await webMcp.execute("save_project_folder");
  expect(result).toMatchObject({ ok: true, data: { stepPaths: [], isDirty: false, pathChanges: [
    { keycapId: active.id, oldPath: active.previewPath, newPath: active.previewPath.replace(/\.svg$/, ".png"), oldFileRetained: true },
  ] } });
});

test("書き込み途中の失敗後はJSONとSTEPの旧版を維持する", async ({ editor, webMcp, projectFolder }) => {
  const { files } = writableProject();
  await editor.open();
  await editor.project.importFiles(files, { directory: true, writable: true });
  const before = await projectFolder.snapshot();
  expect((await webMcp.execute("update", { params: { keyWidth: 28 } })).ok).toBe(true);
  await projectFolder.failNextWrite("keycaps/Esc-1.step");
  await editor.project.saveToFolder();
  await expect(editor.project.status).toContainText("Injected write failure");
  expect(await projectFolder.snapshot()).toEqual(before);
  expect((await webMcp.execute("get_state")).data.project.isDirty).toBe(true);
});

test("フォルダーとZIPの失敗を同じ構造で診断し、以前のプロジェクトを上書きしない", async ({ editor, webMcp }) => {
  const { files, manifest } = writableProject();
  await editor.open();
  await editor.project.importFiles(files, { directory: true, writable: true });
  const bad = { ...files, "KeycapMaker.json": strToU8(JSON.stringify({ ...manifest, schemaVersion: 41 })) };
  await editor.project.importFiles(bad, { directory: true, expectFailure: true });
  const folderReport = (await webMcp.execute("get_project_diagnostics")).data;
  expect(folderReport).toMatchObject({ status: "failed", blocksOverwrite: true, diagnostics: [{
    filePath: "KeycapMaker.json", itemPath: "/schemaVersion", severity: "error",
    detectedVersion: 41, supportedVersions: [1], disposition: "not_adopted",
  }] });
  await expect(editor.project.diagnostics).toContainText("検出版 41 ／ 対応版 1");
  await expect(editor.project.folderSaveButton).toBeDisabled();

  await editor.project.importArchive(zipSync(bad), "Future.zip", { expectFailure: true });
  const zipReport = (await webMcp.execute("get_project_diagnostics")).data;
  expect(zipReport).toEqual(folderReport);
  expect(await editor.project.diagnosticReferences()).toEqual(zipReport.diagnostics.map(({ code, reason, filePath, itemPath }) => ({ code, reason, filePath, itemPath })));
  expect((await webMcp.execute("save_project_folder")).error.code).toBe("project_incompatible");
  await expect(editor.project.cards).toHaveCount(2);
  await expect(editor.project.saveButton).toBeEnabled();
});

test("適用値が同じまま上書きだけを解除してもフォルダーに保存する", async ({ editor, webMcp, projectFolder }) => {
  const { files, manifest } = writableProject();
  const [parent, child] = manifest.keycaps;
  await editor.open();
  const input = await webMcp.execute("get_input");
  const parentJson = input.data.keycaps[0].editorPayload;
  parent.name = "Parent";
  parentJson.params.name = parent.name;
  child.name = "Variant";
  const childJson = { ...parentJson, params: { ...parentJson.params, name: child.name } };
  child.parentKeycapId = parent.id;
  child.parameterOverrides = { keyWidth: parentJson.params.keyWidth };
  manifest.activeKeycapId = child.id;
  files[parent.jsonPath] = strToU8(JSON.stringify(parentJson));
  files[child.jsonPath] = strToU8(JSON.stringify(childJson));
  files["KeycapMaker.json"] = strToU8(JSON.stringify(manifest));

  await editor.project.importFiles(files, { directory: true, writable: true });
  await editor.showDesign();
  await expect(editor.parameters.overrideReset("keyWidth")).toBeVisible();
  const reset = await webMcp.execute("project", { action: "reset-overrides", keys: ["keyWidth"] });
  expect(reset.data.observedParams.keyWidth).toBe(parentJson.params.keyWidth);
  const saved = await webMcp.execute("save_project_folder");
  expect(saved).toMatchObject({ ok: true, data: { updatedPaths: ["KeycapMaker.json"], isDirty: false } });
  const serialized = JSON.parse((await projectFolder.snapshot())["KeycapMaker.json"]);
  expect(serialized.keycaps[1]).toMatchObject({ parentKeycapId: parent.id, parameterOverrides: {} });
});

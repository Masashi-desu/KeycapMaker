import { strFromU8, strToU8, zipSync } from "fflate";
import { test, expect, readDownloadedArchive } from "./fixtures.js";

test("WebMCPの更新をUIへ反映し、不正な部分更新は全体を拒否する", async ({ editor, webMcp }) => {
  await editor.open();
  const updated = await webMcp.execute("update", { params: { name: "Agent Escape", keyWidth: 24 } });
  expect(updated.ok).toBe(true);
  await expect(editor.name).toHaveValue("Agent Escape");
  await expect(editor.width).toHaveValue("24");

  // A valid width is staged before the invalid runtime stem ID is rejected.
  const invalid = await webMcp.execute("update", { params: { name: "Should not apply", keyWidth: 29, stemType: "unknown-stem" } });
  expect(invalid).toMatchObject({ ok: false, error: { code: "invalid_input" } });
  await expect(editor.name).toHaveValue("Agent Escape");
  await expect(editor.width).toHaveValue("24");
  const state = await webMcp.execute("get_state");
  expect(state.data.observedParams).toEqual(updated.data.observedParams);

  await editor.setWidth(30);
  const afterUiEdit = await webMcp.execute("get_state");
  expect(afterUiEdit.data.observedParams.keyWidth).toBe(30);
  const preview = await webMcp.execute("preview");
  expect(preview.ok).toBe(true);
  expect(preview.data.preview.geometry.status).toBe("success");
  expect(preview.data.preview.geometry.parts.length).toBeGreaterThan(0);
  expect(preview.data.preview.geometry.parts.every((part) => part.vertices > 0 && part.faces > 0)).toBe(true);
  await editor.project.open();
  await expect(editor.project.activeCard).toContainText("Agent Escape");
});

test("WebMCPの子キーと上書きはZIPで復元され、親を削除すると現在値で独立する", async ({ editor, webMcp }) => {
  await editor.open();
  const parentEdit = await webMcp.execute("update", { params: { name: "Parent", keyWidth: 20, legendText: "P" } });
  const parentId = parentEdit.data.project.activeKeycapId;
  const added = await webMcp.execute("project", { action: "add-child", keycapId: parentId, name: "Variant" });
  expect(added.ok).toBe(true);
  const childId = added.data.project.activeKeycapId;
  expect(added.data.project.keycaps.at(-1)).toMatchObject({ parentKeycapId: parentId, parameterOverrides: {} });
  const override = await webMcp.execute("update", { params: { legendText: "C" } });
  expect(override.data.project.keycaps.at(-1).parameterOverrides).toEqual({ legendText: "C" });
  await expect(editor.parameters.overrideReset("legendText")).toBeVisible();

  for (const [tool, input] of [
    ["update", { params: { shapeProfile: "typewriter", keyWidth: 23 } }],
    ["project", { action: "reset-overrides", keys: ["legendText", "keyWidth"] }],
    ["project", { action: "add-child", keycapId: childId }],
  ]) {
    expect(await webMcp.execute(tool, input)).toMatchObject({ ok: false, error: { code: "invalid_input" } });
  }
  await webMcp.execute("project", { action: "select", keycapId: parentId });
  await webMcp.execute("update", { params: { keyWidth: 24, legendText: "N" } });
  await webMcp.execute("project", { action: "select", keycapId: childId });
  await editor.project.open();
  const archive = await readDownloadedArchive(await editor.project.save());
  const manifestPath = Object.keys(archive).find((path) => path.endsWith("/KeycapMaker.json"));
  const manifest = JSON.parse(strFromU8(archive[manifestPath]));
  const child = manifest.keycaps.find(({ id }) => id === childId);
  expect(child).toMatchObject({ parentKeycapId: parentId, parameterOverrides: { legendText: "C" } });
  const childPath = manifestPath.replace("KeycapMaker.json", child.jsonPath);
  expect(JSON.parse(strFromU8(archive[childPath])).params).toMatchObject({ name: "Variant", keyWidth: 24, legendText: "C" });

  await editor.project.importArchive(zipSync(archive));
  await editor.showDesign();
  await expect(editor.parameters.overrideReset("legendText")).toBeVisible();
  await editor.project.open();
  const restored = await webMcp.execute("get_state");
  expect(restored.data.project.isDirty).toBe(false);
  expect(restored.data.observedParams).toMatchObject({ keyWidth: 24, legendText: "C" });

  const parent = manifest.keycaps.find(({ id }) => id === parentId);
  const parentPath = manifestPath.replace("KeycapMaker.json", parent.jsonPath);
  const parentPayload = JSON.parse(strFromU8(archive[parentPath]));
  parentPayload.params.keyWidth = 28;
  archive[parentPath] = strToU8(JSON.stringify(parentPayload));
  await editor.project.importArchive(zipSync(archive));
  expect((await webMcp.execute("get_state")).data.observedParams).toMatchObject({ keyWidth: 28, legendText: "C" });
  delete archive[childPath];
  await editor.project.importArchive(zipSync(archive));
  expect((await webMcp.execute("get_state")).data.observedParams).toMatchObject({ keyWidth: 28, legendText: "C" });

  const reset = await webMcp.execute("project", { action: "reset-overrides", keys: ["legendText"] });
  expect(reset.data.observedParams.legendText).toBe("N");
  const deleted = await webMcp.execute("project", { action: "delete", keycapId: parentId });
  expect(deleted.data.project.keycaps).toHaveLength(1);
  expect(deleted.data.project.keycaps[0].parentKeycapId).toBeUndefined();
  expect(deleted.data.observedParams).toMatchObject({ keyWidth: 28, legendText: "N" });
  await expect(editor.project.activeCard).toContainText("Variant");
});

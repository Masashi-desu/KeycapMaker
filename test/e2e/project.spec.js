import { test, expect } from "./fixtures.js";

test("プロジェクト内のキーを切り替えても各キーの編集値を保持する", async ({ editor }) => {
  await editor.open();
  await editor.rename("Escape");
  await editor.setWidth(18);
  await editor.project.open();
  const checkMounted = await editor.captureMountedElements({
    projectName: editor.project.projectName,
    keyboardSummary: editor.project.configureKeyboardButton,
    save: editor.project.saveButton,
    add: editor.project.addButton,
  });
  await editor.project.addCurrent();
  expect(await checkMounted()).toEqual({ projectName: true, keyboardSummary: true, save: true, add: true });
  await expect(editor.project.addButton).toBeFocused();
  await editor.showDesign();
  await editor.rename("Space");
  await editor.setWidth(36);
  await editor.project.open();
  await expect(editor.project.cards).toHaveCount(2);
  await editor.project.select("Escape");
  await editor.showDesign();
  await expect(editor.name).toHaveValue("Escape");
  await expect(editor.width).toHaveValue("18");
  await editor.project.open();
  await editor.project.select("Space");
  await editor.showDesign();
  await expect(editor.name).toHaveValue("Space");
  await expect(editor.width).toHaveValue("36");
});

test("子キーは親の編集に追従し、設計の先頭から上書き項目へ移動して解除できる", async ({ editor, webMcp }) => {
  await editor.open();
  await editor.rename("Parent");
  await editor.project.open();
  await expect(editor.project.selectionBadge(editor.project.entry("Parent"))).toBeVisible();
  await editor.preview.waitForStatus("ready");
  const parentCanvas = await editor.preview.canvas.boundingBox();
  await editor.project.addChild("Parent");
  await expect(editor.project.childCards("Parent").first()).toContainText("Parent（バリエーション 1）");
  await expect(editor.project.selectionBadge()).toHaveCount(1);
  await expect(editor.project.selectionBadge(editor.project.childCards("Parent").first())).toBeVisible();
  await expect(editor.parameters.inheritance).toBeHidden();
  await editor.showDesign();
  await expect(editor.parameters.firstCard.and(editor.parameters.inheritance)).toContainText("Parent");
  expect((await editor.preview.canvas.boundingBox()).width).toBe(parentCanvas.width);
  await expect(editor.shapeProfile).toBeDisabled();
  await editor.setWidth(22);
  await expect(editor.overrideBadge("keyWidth")).toBeVisible();
  await expect(editor.parameters.overrideReset("keyWidth")).toBeVisible();
  await editor.parameters.collapse("shape");
  await editor.parameters.goToOverride("keyWidth");
  await expect(editor.width).toBeFocused();
  await expect(editor.width).toBeInViewport();
  const sideLegend = { sideLegendFrontEnabled: true, sideLegendFrontText: "Fn" };
  expect((await webMcp.execute("update", { params: sideLegend })).ok).toBe(true);
  await editor.parameters.goToOverride("sideLegendFrontText", { keyboard: true });
  await expect(editor.legendPosition("前面サイドウォール")).toBeChecked();
  await expect(editor.legendField("sideLegendFrontText")).toBeFocused();
  await expect(editor.legendField("sideLegendFrontText")).toHaveValue("Fn");
  await webMcp.execute("project", { action: "reset-overrides", keys: Object.keys(sideLegend) });
  await editor.selectLegendPosition("中央の印字");
  await editor.rename("Child A");

  await editor.project.open();
  await editor.project.select("Parent");
  await expect(editor.project.selectionBadge()).toHaveCount(1);
  await expect(editor.project.selectionBadge(editor.project.entry("Parent"))).toBeVisible();
  await editor.showDesign();
  await editor.setWidth(26);
  await editor.openLegends();
  await editor.editLegendText("legendText", "P");
  await editor.project.open();
  await editor.project.addChild("Parent");
  await editor.project.addChild("Parent");
  await editor.project.addChild("Parent");
  await expect(editor.project.cards).toHaveCount(1);
  await expect(editor.project.childCards("Parent")).toHaveCount(4);
  const strip = await editor.project.scrollChildStrip("Parent");
  expect(strip.rowCount).toBe(1);
  expect(strip.scrollLeft).toBeGreaterThan(0);
  expect(strip.gutter).toBe(0);
  expect(strip.thumbHeight).toBe(5);
  await editor.project.toggleChildren("Parent", { keyboard: true });
  await expect(editor.project.childCards("Parent").first()).toBeHidden();
  await editor.project.toggleChildren("Parent", { keyboard: true });
  const previousPreview = await editor.preview.requestId();
  await editor.project.selectChild("Parent", "Child A");
  await editor.preview.waitForNextReady(previousPreview);
  await editor.showDesign();
  await expect(editor.width).toHaveValue("22");
  await expect(editor.legendField("legendText")).toHaveValue("P");
  await editor.setTheme("dark");
  await expect(editor.parameters.overrideReset("keyWidth")).toBeVisible();
  await editor.parameters.restoreInheritedValue("keyWidth");
  await expect(editor.width).toHaveValue("26");
  await expect(editor.parameters.overrideReset("keyWidth")).toBeHidden();
  const state = await webMcp.execute("get_state");
  expect(state.data.project.keycaps.find(({ name }) => name === "Child A").parameterOverrides).toEqual({});

  await editor.resize(390, 844);
  await editor.project.open();
  await expect(editor.project.selectionBadge(editor.project.childCards("Parent").first())).toBeVisible();
  await expect(editor.parameters.inheritance).toBeHidden();
  const mobileStrip = await editor.project.scrollChildStrip("Parent");
  expect(mobileStrip.rowCount).toBe(1);
  expect(mobileStrip.scrollLeft).toBeGreaterThan(0);
  expect(mobileStrip.gutter).toBe(0);
  expect(mobileStrip.thumbHeight).toBe(5);
  await editor.project.select("Parent");
  await expect(editor.project.selectionBadge(editor.project.entry("Parent"))).toBeVisible();
  await editor.showDesign();
  await expect(editor.parameters.inheritance).toBeHidden();
});

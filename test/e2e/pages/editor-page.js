import { ProjectPanel } from "./project-panel.js";
import { PreviewStage } from "./preview-stage.js";
import { KeyboardPanel } from "./keyboard-panel.js";
import { ImportBindingNotice } from "./import-binding-notice.js";
import { readContrastSamples } from "./color-samples.js";
import { DownloadConsent } from "./download-consent.js";
import { ParameterPanel } from "./parameter-panel.js";

export class EditorPage {
  constructor(page) {
    this.page = page;
    this.name = page.locator('[data-field="name"]');
    this.widthSlider = page.locator('input[type="range"][data-field="keyWidth"]');
    this.widthUnits = page.locator('input[data-field="keySizeUnits"]');
    this.wallThickness = page.locator('input[type="number"][data-field="wallThickness"]');
    this.width = page.locator('input[type="number"][data-field="keyWidth"]');
    this.shapeProfile = page.locator('select[data-field="shapeProfile"]');
    this.nameCardIcon = page.locator('[aria-labelledby="design-name-card-title"] .field-group-card__icon-symbol');
    this.shapeToggle = page.locator('[data-field-group-toggle="shape"]');
    this.keytopToggle = page.locator('[data-field-group-toggle="top"]');
    this.legendToggle = page.locator('[data-field-group-toggle="legend"]');
    this.legendPositions = page.getByRole("radiogroup", { name: "印字位置" });
    this.legendFields = page.locator("#legend-position-fields");
    this.designTab = page.locator('[data-sidebar-tab="design"]');
    this.designPanel = page.locator('.inspector-panel--design');
    this.pageScrollThumb = page.locator("body > .os-scrollbar-vertical.os-scrollbar-visible .os-scrollbar-handle");
    this.parameters = new ParameterPanel(page);
    this.preview = new PreviewStage(page);
    this.project = new ProjectPanel(page, this.preview);
    this.keyboard = new KeyboardPanel(page);
    this.importReport = new ImportBindingNotice(page);
    this.consent = new DownloadConsent(page);
    this.themeOptions = {
      light: page.locator('[data-theme-option="light"]'),
      dark: page.locator('[data-theme-option="dark"]'),
    };
  }

  async open() {
    await this.page.goto("/");
    await this.name.waitFor({ state: "visible" });
    await this.expandShape();
  }

  async showDesign() {
    await this.designTab.click();
    await this.expandShape();
  }

  async captureMountedElements(locators) {
    const elements = await Promise.all(Object.entries(locators).map(async ([name, locator]) =>
      ({ name, locator, original: await locator.elementHandle() })));
    return async () => Object.fromEntries(await Promise.all(elements.map(async ({ name, locator, original }) => {
      try {
        return [name, await locator.evaluate((current, previous) => current === previous, original)];
      } finally {
        await original.dispose();
      }
    })));
  }

  async pageScrollMetrics() {
    return this.page.evaluate(() => ({
      gutter: window.innerWidth - document.documentElement.clientWidth,
      position: window.scrollY,
    }));
  }

  async dragPageScrollThumb(distance) {
    await this.pageScrollThumb.waitFor({ state: "visible" });
    const { x, y, width, height } = await this.pageScrollThumb.boundingBox();
    const centerX = x + width / 2;
    const centerY = y + height / 2;
    await this.page.mouse.move(centerX, centerY);
    await this.page.mouse.down();
    await this.page.mouse.move(centerX, centerY + distance, { steps: 4 });
    await this.page.mouse.up();
  }

  async expandShape() {
    if (await this.shapeToggle.getAttribute("aria-expanded") === "false") {
      await this.shapeToggle.click();
    }
    await this.width.waitFor({ state: "visible" });
  }

  async openKeytop() {
    if (await this.keytopToggle.getAttribute("aria-expanded") === "false") await this.keytopToggle.click();
    await this.fieldIcon("topCornerRadius").waitFor({ state: "visible" });
  }

  fieldIcon(key) {
    return this.designPanel.locator(".field-heading")
      .filter({ has: this.page.locator(`[id="field-label-${key}"]`) })
      .locator(".field-leading-icon__symbol");
  }

  overrideBadge(key) {
    return this.designPanel.locator(`[data-inheritance-field="${key}"]`);
  }

  async openLegends() {
    if (await this.legendToggle.getAttribute("aria-expanded") === "false") await this.legendToggle.click();
    await this.legendPositions.waitFor({ state: "visible" });
  }

  legendPosition(label) {
    return this.legendPositions.getByRole("radio", { name: label, exact: true });
  }

  async selectLegendPosition(label) {
    await this.legendPosition(label).check();
  }

  async nextLegendPosition(label) {
    await this.legendPosition(label).press("ArrowRight");
  }

  legendField(key) {
    return this.legendFields.locator(`[data-field="${key}"]`);
  }

  async enableLegend(key) {
    await this.legendField(key).check();
  }

  async editLegendText(key, text) {
    await this.legendField(key).fill(text);
  }

  async rename(name) {
    await this.name.fill(name);
    await this.name.blur();
  }

  async focusWidth() {
    await this.width.focus();
  }

  async focusWidthUnits() {
    await this.widthUnits.focus();
  }

  async focusLegendText() {
    await this.legendField("legendText").focus();
  }

  async focusWallThickness() {
    await this.wallThickness.focus();
  }

  async stepWidthWithWheel(delta) {
    await this.widthSlider.hover();
    await this.page.mouse.wheel(delta, 0);
  }

  async setWidth(width) {
    await this.width.fill(String(width));
    await this.width.blur();
  }

  async setTheme(theme) {
    await this.themeOptions[theme].click();
    await this.page.waitForFunction((expected) => document.documentElement.dataset.theme === expected
      && !document.documentElement.classList.contains("is-theme-transitioning"), theme);
  }

  async readInputColors() {
    return this.designPanel.evaluate(readContrastSamples, '[data-field="name"], input[type="number"][data-field="keyWidth"]');
  }

  async resize(width, height) { await this.page.setViewportSize({ width, height }); }

  async collapseMobileInspector() {
    const toggle = this.page.locator("[data-mobile-inspector-toggle]");
    if (await toggle.getAttribute("aria-expanded") === "true") await toggle.click();
  }
}

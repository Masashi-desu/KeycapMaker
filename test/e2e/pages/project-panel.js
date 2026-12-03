import { dropProjectFiles } from "../support/project-folder.js";
import { ExportDialog } from "./export-dialog.js";
import { DownloadConsent } from "./download-consent.js";

export class ProjectPanel {
  constructor(page, preview) {
    this.page = page;
    this.tab = page.locator('[data-sidebar-tab="project"]');
    this.cards = page.locator("[data-project-keycap-card]");
    this.activeCard = page.locator("[data-project-keycap-card].is-active");
    this.addButton = page.locator("[data-project-add-current]");
    this.configureKeyboardButton = page.locator(".keyboard-project-summary [data-keyboard-open]");
    this.placementDialog = page.locator("#project-placement-dialog");
    this.placementCount = this.placementDialog.locator("#project-placement-count");
    this.placementHighlights = this.placementDialog.locator(".keyboard-map-key.is-highlighted");
    this.placementClose = this.placementDialog.getByRole("button", { name: "閉じる", exact: true });
    this.saveButton = page.locator('[data-project-save]');
    this.folderSaveButton = page.locator("[data-project-save-folder]");
    this.authorizeButton = page.locator("[data-project-authorize-folder]");
    this.projectName = page.locator("[data-project-name]");
    this.diagnostics = page.locator("[data-project-diagnostics]");
    this.conflictPaths = page.locator("[data-project-conflict-paths]");
    this.pathChanges = page.locator("[data-project-path-changes]");
    this.status = page.locator('.project-status[aria-live]');
    this.preview = preview;
    this.consent = new DownloadConsent(page);
  }

  entry(name) {
    return this.cards.filter({ has: this.page.getByText(name, { exact: true }).and(this.page.locator('.project-keycap-item__title-row strong')) });
  }

  selectionBadge(card = this.page) {
    return card.getByRole("img", { name: "編集中", exact: true });
  }

  async open() {
    await this.tab.click();
    await this.addButton.waitFor({ state: "visible" });
  }

  async addCurrent() {
    const count = await this.cards.count();
    await this.addButton.click();
    await this.cards.nth(count).waitFor({ state: "visible" });
  }

  childGroup(parent) {
    return this.entry(parent).locator("[data-project-child-group]");
  }

  childCards(parent) {
    return this.childGroup(parent).locator("[data-project-child-card]");
  }

  async toggleChildren(parent, { keyboard = false } = {}) {
    const summary = this.childGroup(parent).locator("summary", { hasText: "バリエーション" });
    if (keyboard) await summary.press("Enter");
    else await summary.click();
  }

  async addChild(parent) {
    const group = this.childGroup(parent);
    if (await group.getAttribute("open") === null) await this.toggleChildren(parent);
    const cards = this.childCards(parent);
    const count = await cards.count();
    await group.getByRole("button", { name: "バリエーションを追加", exact: true }).click();
    await cards.nth(count).waitFor({ state: "visible" });
  }

  async selectChild(parent, name) {
    const child = this.childCards(parent).filter({ hasText: name });
    await child.locator("[data-project-child-select]").click();
    await child.and(this.page.locator(".is-active")).waitFor({ state: "visible" });
  }

  async scrollChildStrip(parent) {
    const strip = this.childGroup(parent).locator("[data-project-child-strip]");
    await strip.locator(".os-scrollbar-horizontal.os-scrollbar-visible").waitFor({ state: "visible" });
    return strip.evaluate((strip) => {
      strip.scrollLeft = strip.scrollWidth;
      const thumb = strip.querySelector(".os-scrollbar-horizontal .os-scrollbar-handle");
      return {
        scrollLeft: strip.scrollLeft,
        rowCount: new Set([...strip.querySelectorAll("[data-project-child-card]")].map((card) => card.offsetTop)).size,
        gutter: strip.offsetHeight - strip.clientHeight,
        thumbHeight: thumb.getBoundingClientRect().height,
      };
    });
  }

  async recaptureActivePreview() {
    await this.activeCard.locator("[data-project-keycap-recapture]").click();
  }

  async openKeyboardConfiguration() {
    await this.configureKeyboardButton.click();
  }

  placementButton(name) {
    return this.page.getByRole("button", { name: `「${name}」の配置先を表示`, exact: true });
  }

  async openPlacements(name, { key } = {}) {
    const button = this.placementButton(name);
    if (key) await button.press(key);
    else await button.click();
  }

  async closePlacements({ escape = false } = {}) {
    if (escape) await this.placementClose.press("Escape");
    else await this.placementClose.click();
  }

  placementSlot(id) {
    return this.placementDialog.locator(`[data-project-placement-slot="${id}"]`);
  }

  async togglePlacement(id, { key } = {}) {
    const slot = this.placementSlot(id);
    if (key) await slot.press(key);
    else await slot.click();
  }

  async placementButtonLayout(name) {
    return this.placementButton(name).evaluate((button) => {
      const rect = button.getBoundingClientRect();
      const design = button.previousElementSibling.getBoundingClientRect();
      const row = button.parentElement.getBoundingClientRect();
      return {
        rightOfDesign: rect.left >= design.right,
        alignedWithDesign: rect.top === design.top,
        fitsActionRow: rect.right <= row.right,
      };
    });
  }

  async select(name) {
    await this.entry(name).locator("[data-project-keycap-select]").click();
    await this.activeCard.filter({ has: this.page.getByText(name, { exact: true }) }).waitFor({ state: "visible" });
  }

  async openExport(name) {
    await this.entry(name).locator("[data-project-keycap-export]").click();
    const dialog = new ExportDialog(this.page);
    await dialog.root.waitFor({ state: "visible" });
    return dialog;
  }

  async save() {
    const pendingDownload = this.page.waitForEvent("download");
    await this.saveButton.click();
    await this.consent.accept();
    const download = await pendingDownload;
    await this.saveButton.waitFor({ state: "visible" });
    return download;
  }

  async saveToFolder() {
    await this.folderSaveButton.click();
  }

  async allowFolderWrites() {
    await this.authorizeButton.click();
  }

  async renameProject(name) {
    await this.projectName.fill(name);
    await this.projectName.blur();
  }

  async diagnosticReferences() {
    return this.diagnostics.locator("[data-project-diagnostic]").evaluateAll((items) => items.map((item) => ({
      code: item.dataset.code,
      reason: item.querySelector("[data-project-diagnostic-reason]").textContent,
      filePath: item.querySelector("[data-project-diagnostic-file]").textContent,
      itemPath: item.querySelector("[data-project-diagnostic-pointer]").textContent,
    })));
  }

  async importArchive(bytes, name = "Project.zip", options = {}) {
    await this.importFiles({ [name]: bytes }, options);
  }

  async importFiles(files, { expectFailure = false, ...options } = {}) {
    const previousRequest = await this.preview.requestId();
    await dropProjectFiles(this.page, files, options);
    await this.addButton.waitFor({ state: "visible" });
    if (!expectFailure) await this.preview.waitForNextReady(previousRequest);
    await this.page.waitForFunction(() => !document.querySelector("[data-project-save]")?.disabled);
  }
}

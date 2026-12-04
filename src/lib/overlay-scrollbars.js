import { OverlayScrollbars } from "overlayscrollbars";

const scrollbarElements = new WeakSet();

export function isOverlayScrollbarElement(node) {
  return scrollbarElements.has(node);
}

const scrollAreas = [
  ".inspector-card",
  ".project-child-strip",
  ".project-placement-dialog",
  ".font-picker-option-list",
  ".font-picker-source-editor__textarea > textarea",
  ".font-attribution-card__body",
  ".icon-picker-option-list",
  ".keycap-export-overlay",
  ".download-consent-dialog",
  ".download-consent-body",
  ".keyboard-candidates",
  ".project-diagnostics__items",
].join(", ");

export function installOverlayScrollbars() {
  const instances = new Map();

  function mount(target) {
    if (instances.has(target)) return;
    const textarea = target instanceof HTMLTextAreaElement;
    // Keep the original scrolling element so focus, scroll offsets and events still belong to it.
    const instance = OverlayScrollbars({
      target,
      elements: { viewport: target },
      scrollbars: { slot: textarea ? target.parentElement : target },
    }, {
      scrollbars: { theme: "os-theme-keycap" },
    });
    if (!OverlayScrollbars.valid(instance)) return;
    const { scrollbarHorizontal, scrollbarVertical } = instance.elements();
    scrollbarElements.add(scrollbarHorizontal.scrollbar);
    scrollbarElements.add(scrollbarVertical.scrollbar);
    instances.set(target, instance);
    if (textarea) {
      const update = () => instance.update(true);
      target.addEventListener("input", update);
      instance.on("destroyed", () => target.removeEventListener("input", update));
    }
  }

  mount(document.body);
  document.body.querySelectorAll(scrollAreas).forEach(mount);

  const observer = new MutationObserver((changes) => {
    for (const [target, instance] of instances) {
      if (!target.isConnected) {
        instance.destroy();
        instances.delete(target);
      }
    }

    for (const { target, addedNodes, removedNodes } of changes) {
      // Result lists can replace their children while retaining the scrolling element.
      const instance = instances.get(target);
      if (instance && removedNodes.length) {
        const { scrollbarHorizontal, scrollbarVertical } = instance.elements();
        const slot = target instanceof HTMLTextAreaElement ? target.parentElement : target;
        for (const { scrollbar } of [scrollbarHorizontal, scrollbarVertical]) {
          if (!scrollbar.isConnected) slot.append(scrollbar);
        }
      }
      for (const node of addedNodes) {
        if (!(node instanceof HTMLElement) || !node.isConnected) continue;
        if (node.matches(scrollAreas)) mount(node);
        node.querySelectorAll(scrollAreas).forEach(mount);
      }
    }
  });
  observer.observe(document.body, { childList: true, subtree: true });

  return () => {
    observer.disconnect();
    instances.forEach((instance) => instance.destroy());
  };
}

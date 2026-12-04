import { isOverlayScrollbarElement } from "./overlay-scrollbars.js";

function getNodeKey(node) {
  if (node.nodeType !== Node.ELEMENT_NODE) return node.nodeType;
  const identity = node.id || node.getAttribute("data-render-key")
    || node.getAttribute("aria-labelledby") || node.getAttribute("data-field")
    || (node.localName === "option" ? node.getAttribute("value") : node.classList[0]);
  return `${node.nodeName}:${node.getAttribute("type") ?? ""}:${identity ?? ""}`;
}

function syncAttributes(current, next) {
  for (const { name } of Array.from(current.attributes)) {
    if (next.hasAttribute(name) || name.startsWith("data-overlayscrollbars")) continue;
    // OverlayScrollbars owns the inline styles on its viewports.
    if (name === "style" && current.hasAttribute("data-overlayscrollbars-viewport")) continue;
    current.removeAttribute(name);
  }
  for (const { name, value } of next.attributes) {
    if (current.getAttribute(name) !== value) current.setAttribute(name, value);
  }
}

function syncNode(current, next) {
  if (current.nodeType !== Node.ELEMENT_NODE) {
    if (current.nodeValue !== next.nodeValue) current.nodeValue = next.nodeValue;
    return;
  }
  if (next.hasAttribute("data-render-managed")) return;

  // Read select values before moving any replacement options out of the template.
  const isInput = current instanceof HTMLInputElement;
  const value = current instanceof HTMLSelectElement || (isInput && next.hasAttribute("value"))
    ? next.value : undefined;
  syncAttributes(current, next);
  syncInspectorChildren(current, next);
  if (value !== undefined && current.value !== value) current.value = value;
  if (isInput && (next.type === "checkbox" || next.type === "radio") && current.checked !== next.checked) {
    current.checked = next.checked;
  }
}

// Match rendered siblings before moving them so removing one section leaves the others mounted.
export function syncInspectorChildren(container, template) {
  let anchor = container.firstChild;
  let pending = template.firstChild;
  // Most updates change values in place and can walk the two trees in order.
  while (anchor && pending && !isOverlayScrollbarElement(anchor) && getNodeKey(anchor) === getNodeKey(pending)) {
    syncNode(anchor, pending);
    anchor = anchor.nextSibling;
    pending = pending.nextSibling;
  }
  if (!anchor && !pending) return;

  const siblingsByKey = new Map();
  for (let child = anchor; child; child = child.nextSibling) {
    if (isOverlayScrollbarElement(child)) continue;
    const key = getNodeKey(child);
    if (!siblingsByKey.has(key)) siblingsByKey.set(key, []);
    siblingsByKey.get(key).push(child);
  }

  const matches = [];
  for (let next = pending; next; next = next.nextSibling) {
    const current = siblingsByKey.get(getNodeKey(next))?.shift();
    matches.push({ current, next });
  }
  // The first retained child becomes the insertion point once stale siblings are removed.
  const previous = anchor ? anchor.previousSibling : container.lastChild;
  for (const unused of siblingsByKey.values()) {
    for (const child of unused) child.remove();
  }

  anchor = previous ? previous.nextSibling : container.firstChild;
  for (const { current, next } of matches) {
    while (isOverlayScrollbarElement(anchor)) anchor = anchor.nextSibling;
    if (!current) {
      container.insertBefore(next, anchor);
      continue;
    }
    if (current !== anchor) container.insertBefore(current, anchor);
    syncNode(current, next);
    anchor = current.nextSibling;
  }
}

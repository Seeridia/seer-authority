export const sectionSelector = "h2[id], h3[id], [data-section][id]";

export function currentSection(headings: HTMLElement[]) {
  const line = (document.querySelector("header")?.getBoundingClientRect().bottom ?? 0) + 40;
  return headings.findLast((heading) => heading.getBoundingClientRect().top <= line);
}

function anchorId() {
  try {
    return decodeURIComponent(location.hash.slice(1));
  } catch {
    return "";
  }
}

export function readingTarget() {
  const main = document.getElementById("main");
  if (!main) return;
  const target = document.getElementById(anchorId());
  if (target && main.contains(target)) {
    const { top } = target.getBoundingClientRect();
    if (top >= -2 && top < innerHeight) return target;
  }
  return currentSection(Array.from(main.querySelectorAll<HTMLElement>(sectionSelector)));
}

// Some SDK releases and framework examples omit entire sections. Move to
// their explanation, keeping the original section name out of copied links.
function resolveTarget(id: string) {
  const target = document.getElementById(id);
  if (target) return target;
  const fallback = Array.from(document.querySelectorAll<HTMLElement>("main [data-replaces]")).find(
    (node) => node.dataset.replaces?.split(" ").includes(id),
  );
  if (fallback && anchorId() === id) {
    const address = new URL(location.href);
    address.hash = fallback.id;
    history.replaceState(history.state, "", address);
  }
  return fallback;
}

export function keepPosition() {
  const target = readingTarget();
  const offset = target?.getBoundingClientRect().top;
  requestAnimationFrame(() => {
    if (location.hash) resolveTarget(anchorId());
    if (!target || offset === undefined) return;
    const next = resolveTarget(target.id);
    if (!next) return;
    if (target.id !== next.id) next.scrollIntoView({ block: "start" });
    else window.scrollBy(0, next.getBoundingClientRect().top - offset);
  });
}

export function alignAnchor() {
  if (!location.hash) return;
  requestAnimationFrame(() => resolveTarget(anchorId())?.scrollIntoView({ block: "start" }));
}

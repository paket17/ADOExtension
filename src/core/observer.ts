import type { FeatureContext, FeaturePlugin } from './feature';

const DEFAULT_RENDER_DELAY_MS = 50;

function isOwnNode(node: Node, ownClasses: ReadonlySet<string>): boolean {
  if (!(node instanceof Element)) return false;
  return Array.from(node.classList).some((cls) => ownClasses.has(cls));
}

function areAllOwnMutations(
  mutations: readonly MutationRecord[],
  ownClasses: ReadonlySet<string>,
): boolean {
  return mutations.every((m) =>
    [...m.addedNodes, ...m.removedNodes].every((node) => isOwnNode(node, ownClasses)),
  );
}

export function startObserver(
  features: readonly FeaturePlugin[],
  renderDelayMs = DEFAULT_RENDER_DELAY_MS,
): FeatureContext {
  const ownClasses = new Set(features.flatMap((f) => f.ownClasses));
  let renderTimer: ReturnType<typeof setTimeout> | undefined;

  const activeFeatures = () => features.filter((f) => f.match(window.location));

  const renderNow = () => {
    clearTimeout(renderTimer);
    renderTimer = undefined;
    for (const feature of activeFeatures()) {
      try {
        feature.render(ctx);
      } catch (err) {
        console.warn(`[ado-ext:${feature.id}]`, err);
      }
    }
  };

  const scheduleRender = () => {
    clearTimeout(renderTimer);
    renderTimer = setTimeout(renderNow, renderDelayMs);
  };

  const ctx: FeatureContext = { scheduleRender, renderNow };

  for (const feature of features) {
    feature.init?.(ctx);
  }

  new MutationObserver((mutations) => {
    if (areAllOwnMutations(mutations, ownClasses)) return;

    const addedNodes = mutations.flatMap((m) => Array.from(m.addedNodes));
    if (activeFeatures().some((f) => f.hasUrgentMutations?.(addedNodes))) {
      renderNow();
    } else {
      scheduleRender();
    }
  }).observe(document.body, { childList: true, subtree: true });

  renderNow();
  return ctx;
}

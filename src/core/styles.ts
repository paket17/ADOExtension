import type { FeaturePlugin } from './feature';

const STYLE_ELEMENT_ID = 'ado-ext-styles';

export function injectFeatureStyles(features: readonly FeaturePlugin[]): void {
  if (document.getElementById(STYLE_ELEMENT_ID)) return;

  const css = features
    .map((f) => f.styles?.trim())
    .filter((s): s is string => Boolean(s))
    .join('\n\n');

  if (!css) return;

  const style = document.createElement('style');
  style.id = STYLE_ELEMENT_ID;
  style.textContent = css;
  document.head.appendChild(style);
}

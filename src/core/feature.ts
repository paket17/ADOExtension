export interface FeatureContext {
  scheduleRender: () => void;
  renderNow: () => void;
}

export interface FeaturePlugin {
  readonly id: string;
  readonly ownClasses: readonly string[];
  readonly styles?: string;
  match(url: Location): boolean;
  hasUrgentMutations?(addedNodes: readonly Node[]): boolean;
  init?(ctx: FeatureContext): void;
  render(ctx: FeatureContext): void;
}

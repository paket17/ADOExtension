import type { FeaturePlugin } from '../../core/feature';
import { mountReactWidget } from '../../core/react-mount';
import { collectionUrl, parsePrListUrl, parsePrUrl } from '../../tfs/context';
import type { RepoRef } from '../pr-test-decomposition/settings';
import { ExtHeaderMenu } from './ExtHeaderMenu';
import styles from './styles.css';

const EXT_HEADER_ITEM_CLASS = 'cc-ext-header-item';
const EXT_HEADER_BADGE_CLASS = 'cc-ext-header-badge';
const EXT_MENU_POPOVER_CLASS = 'cc-ext-menu-popover';
const EXT_ONBOARDING_TIP_CLASS = 'cc-ext-onboarding-tip';
const PR_SETTINGS_BACKDROP_CLASS = 'cc-pr-settings-backdrop';

function resolveCurrentLocation(): { collection: string; repo: RepoRef | null } | null {
  const prList = parsePrListUrl();
  if (prList) {
    return {
      collection: prList.collection,
      repo: { project: prList.project, repository: prList.repository },
    };
  }

  const pr = parsePrUrl();
  if (pr) {
    return {
      collection: pr.collection,
      repo: { project: pr.project, repository: pr.repository },
    };
  }

  const col = collectionUrl().replace(/^\/+/, '');
  if (!col || col.startsWith('_')) return null;
  return { collection: col, repo: null };
}

function syncHeaderMenu(): void {
  const menubar = document.querySelector('.region-header-menubar');
  if (!(menubar instanceof HTMLElement)) return;

  const location = resolveCurrentLocation();
  if (!location) return;

  const targetKey = `${location.collection.toLowerCase()}/${location.repo ? `${location.repo.project}/${location.repo.repository}`.toLowerCase() : ''}`;
  const existing = menubar.querySelector(`.${EXT_HEADER_ITEM_CLASS}`);
  if (existing instanceof HTMLElement) {
    if (existing.dataset.locationKey === targetKey) return;
    existing.dataset.locationKey = targetKey;
    mountReactWidget(
      existing,
      <ExtHeaderMenu collection={location.collection} currentRepo={location.repo} />,
    );
    return;
  }

  const wrapper = document.createElement('div');
  wrapper.className = `${EXT_HEADER_ITEM_CLASS} bolt-expandable-container flex-row flex-center`;
  wrapper.setAttribute('role', 'menuitem');
  wrapper.dataset.locationKey = targetKey;
  menubar.prepend(wrapper);

  mountReactWidget(
    wrapper,
    <ExtHeaderMenu collection={location.collection} currentRepo={location.repo} />,
  );
}

export const extMenuFeature: FeaturePlugin = {
  id: 'ext-menu',
  ownClasses: [
    EXT_HEADER_ITEM_CLASS,
    EXT_HEADER_BADGE_CLASS,
    EXT_MENU_POPOVER_CLASS,
    EXT_ONBOARDING_TIP_CLASS,
    PR_SETTINGS_BACKDROP_CLASS,
  ],
  styles,
  match: () => true,
  render() {
    syncHeaderMenu();
  },
};

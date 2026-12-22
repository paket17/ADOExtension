import type { FeaturePlugin } from '../../core/feature';
import { mountReactWidget, unmountReactWidget } from '../../core/react-mount';
import { isPrListPage, parsePrListUrl } from '../../tfs/context';
import { PrSettingsTrigger } from './PrSettingsTrigger';
import {
  getTestPlanProjectsForRepo,
  getVisibleSourceRepos,
  getVisibleTestLinkRepos,
  loadPrExtraSettings,
  PR_SETTINGS_CHANGED_EVENT,
  repoKey,
  type RepoRef,
} from './settings';
import styles from './styles.css';
import { clearTestPlanCaches } from './test-plan-links';
import {
  removeTestLinkBadges,
  syncTestLinkBadges,
  TEST_LINK_BADGE_CLASS,
  TEST_LINK_GROUP_CLASS,
} from './test-pr-badges';
import { clearTestPrCaches } from './test-pr-links';
import { TestDecompositionPrSection } from './TestDecompositionPrSection';

const PR_TD_CARD_CLASS = 'cc-pr-test-decomposition-card';
const PR_SETTINGS_TRIGGER_CLASS = 'cc-pr-settings-trigger-wrap';
const PR_SETTINGS_BACKDROP_CLASS = 'cc-pr-settings-backdrop';

function isMineTabActive(): boolean {
  return document.querySelector('#__bolt-tab-mine[aria-selected="true"]') !== null;
}

function removeCardsIfMounted(): void {
  const existingCards = document.querySelectorAll(`.${PR_TD_CARD_CLASS}`);
  for (const card of existingCards) {
    unmountReactWidget(card);
    card.remove();
  }
}

function findPrSectionsContainer(): HTMLElement | null {
  const existingSection = document.querySelector(
    `.repos-pr-section-card:not(.${PR_TD_CARD_CLASS})`,
  );
  const sectionParent = existingSection?.parentElement;
  if (sectionParent instanceof HTMLElement) return sectionParent;

  const pageContent =
    document.querySelector('.bolt-page .page-content.page-content-top') ??
    document.querySelector('.page-content');
  return pageContent instanceof HTMLElement ? pageContent : null;
}

function findTabBarContainer(): HTMLElement | null {
  const mineTab = document.querySelector('#__bolt-tab-mine');
  const tabBar = mineTab?.closest('.bolt-tabbar');
  return tabBar instanceof HTMLElement ? tabBar : null;
}

function ensureSettingsTrigger(collection: string, currentRepo: RepoRef): void {
  const tabBar = findTabBarContainer();
  if (!tabBar) return;

  const targetKey = `${collection.toLowerCase()}/${repoKey(currentRepo)}`;
  const existing = tabBar.querySelector(`.${PR_SETTINGS_TRIGGER_CLASS}`);
  if (existing instanceof HTMLElement) {
    if (existing.dataset.repoKey === targetKey) return;
    unmountReactWidget(existing);
    existing.remove();
  }

  const wrapper = document.createElement('div');
  wrapper.className = `${PR_SETTINGS_TRIGGER_CLASS} flex-row flex-center`;
  wrapper.dataset.repoKey = targetKey;
  tabBar.appendChild(wrapper);

  mountReactWidget(wrapper, <PrSettingsTrigger collection={collection} currentRepo={currentRepo} />);
}

function syncExtraSectionCards(
  collection: string,
  visibleRepos: readonly RepoRef[],
): void {
  if (visibleRepos.length === 0) {
    removeCardsIfMounted();
    return;
  }

  const container = findPrSectionsContainer();
  if (!container) return;

  const desiredSignature = visibleRepos
    .map((repo) => `${collection.toLowerCase()}/${repoKey(repo)}`)
    .join('|');
  const mountedSignature = Array.from(container.querySelectorAll(`.${PR_TD_CARD_CLASS}`))
    .map((el) => (el instanceof HTMLElement ? el.dataset.sectionKey ?? '' : ''))
    .join('|');

  if (desiredSignature === mountedSignature) return;

  removeCardsIfMounted();

  const zeroData = container.querySelector('.vss-ZeroData');

  for (const repo of visibleRepos) {
    const card = document.createElement('div');
    card.className = `${PR_TD_CARD_CLASS} flex-noshrink repos-pr-section-card bolt-card-with-header bolt-card flex-column depth-8 bolt-card-white`;
    card.dataset.sectionKey = `${collection.toLowerCase()}/${repoKey(repo)}`;
    if (zeroData && zeroData.parentElement === container) {
      container.insertBefore(card, zeroData);
    } else {
      container.appendChild(card);
    }

    mountReactWidget(
      card,
      <TestDecompositionPrSection
        collection={collection}
        targetProject={repo.project}
        targetRepository={repo.repository}
      />,
    );
  }
}

function syncExtraSections(): void {
  const params = parsePrListUrl();
  if (!params) return;

  const currentRepo: RepoRef = {
    project: params.project,
    repository: params.repository,
  };

  ensureSettingsTrigger(params.collection, currentRepo);

  if (!isMineTabActive()) {
    removeCardsIfMounted();
    removeTestLinkBadges();
    return;
  }

  const settings = loadPrExtraSettings();
  const visibleRepos = getVisibleSourceRepos(currentRepo, settings);
  const testLinkRepos = getVisibleTestLinkRepos(currentRepo, settings);
  const testPlanProjects = getTestPlanProjectsForRepo(currentRepo, settings);

  syncExtraSectionCards(params.collection, visibleRepos);
  void syncTestLinkBadges(params.collection, testLinkRepos, testPlanProjects);
}

export const prTestDecompositionFeature: FeaturePlugin = {
  id: 'pr-test-decomposition',
  ownClasses: [
    PR_TD_CARD_CLASS,
    PR_SETTINGS_TRIGGER_CLASS,
    PR_SETTINGS_BACKDROP_CLASS,
    TEST_LINK_GROUP_CLASS,
    TEST_LINK_BADGE_CLASS,
  ],
  styles,
  match: isPrListPage,
  init() {
    window.addEventListener(PR_SETTINGS_CHANGED_EVENT, () => {
      clearTestPrCaches();
      clearTestPlanCaches();
      syncExtraSections();
    });
  },
  render() {
    syncExtraSections();
  },
};

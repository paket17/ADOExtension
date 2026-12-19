import type { FeaturePlugin } from '../../core/feature';
import { addOptionalReviewer, getPrReviewers } from '../../tfs/api';
import { getCurrentUserId, isPrPage, parsePrUrl } from '../../tfs/context';

const PR_OPT_BTN_WRAP_CLASS = 'cc-pr-opt-reviewer-wrap';

async function handleAddMeClick(btn: HTMLButtonElement): Promise<void> {
  const pr = parsePrUrl();
  if (!pr) return;

  btn.disabled = true;
  btn.classList.remove('enabled');

  try {
    const userId = await getCurrentUserId();
    const reviewers = await getPrReviewers(pr);
    if (reviewers.some((r) => r.id?.toLowerCase() === userId.toLowerCase())) return;

    await addOptionalReviewer(pr, userId);
  } catch (err) {
    console.warn('[cc-pr-reviewer]', err);
    btn.disabled = false;
    btn.classList.add('enabled');
  }
}

export const prOptionalReviewerFeature: FeaturePlugin = {
  id: 'pr-optional-reviewer',
  ownClasses: [PR_OPT_BTN_WRAP_CLASS],
  match: isPrPage,
  render() {
    const addWrapper = document
      .querySelector('#__bolt-add-reviewer-menu')
      ?.closest('.bolt-header-command-item-button');
    const group = addWrapper?.parentElement;
    if (!group || group.querySelector(`.${PR_OPT_BTN_WRAP_CLASS}`)) return;

    const wrap = document.createElement('div');
    wrap.className = `bolt-header-command-item-button inline-flex-row ${PR_OPT_BTN_WRAP_CLASS}`;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.setAttribute('role', 'menuitem');
    btn.className = 'bolt-button enabled bolt-focus-treatment';
    btn.title = 'Add me as an optional reviewer';

    const label = document.createElement('span');
    label.className = 'bolt-button-text body-m';
    label.textContent = 'Add me';
    btn.appendChild(label);

    btn.addEventListener('click', () => {
      void handleAddMeClick(btn);
    });

    wrap.appendChild(btn);
    group.insertBefore(wrap, addWrapper);
  },
};

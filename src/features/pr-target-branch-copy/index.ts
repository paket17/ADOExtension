import type { FeaturePlugin } from '../../core/feature';
import { isPrPage } from '../../tfs/context';
import styles from './styles.css';

const PR_TARGET_COPY_CLASS = 'cc-pr-target-branch-copy';
const COPY_FEEDBACK_MS = 1500;

function createCopyButton(targetLink: Element): HTMLDivElement {
  const wrap = document.createElement('div');
  wrap.className = `bolt-clipboard-button repos-pr-source-branch-clipboard-button ${PR_TARGET_COPY_CLASS}`;

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.setAttribute('aria-label', 'Copy to clipboard');
  btn.title = 'Copy target branch';
  btn.className =
    'bolt-button bolt-icon-button enabled subtle icon-only bolt-focus-treatment';

  const outerSpan = document.createElement('span');
  outerSpan.className = 'fluent-icons-enabled';

  const icon = document.createElement('span');
  icon.setAttribute('aria-hidden', 'true');
  icon.className = 'left-icon flex-noshrink fabric-icon ms-Icon--Copy medium';

  outerSpan.appendChild(icon);
  btn.appendChild(outerSpan);
  wrap.appendChild(btn);

  let resetTimer: ReturnType<typeof setTimeout> | undefined;

  btn.addEventListener('click', async () => {
    const branchName = targetLink.textContent?.trim() ?? '';
    if (!branchName) return;

    try {
      await navigator.clipboard.writeText(branchName);
    } catch (err) {
      console.warn('[cc-pr-target-copy]', err);
      return;
    }

    clearTimeout(resetTimer);
    wrap.classList.add('visible');
    icon.classList.replace('ms-Icon--Copy', 'ms-Icon--CheckMark');
    resetTimer = setTimeout(() => {
      wrap.classList.remove('visible');
      icon.classList.replace('ms-Icon--CheckMark', 'ms-Icon--Copy');
    }, COPY_FEEDBACK_MS);
  });

  return wrap;
}

export const prTargetBranchCopyFeature: FeaturePlugin = {
  id: 'pr-target-branch-copy',
  ownClasses: [PR_TARGET_COPY_CLASS],
  styles,
  match: isPrPage,
  render() {
    for (const branches of document.querySelectorAll('.pr-header-branches')) {
      if (branches.querySelector(`.${PR_TARGET_COPY_CLASS}`)) continue;

      const targetLink = branches.querySelectorAll('a.bolt-link')[1];
      if (!targetLink) continue;

      targetLink.after(createCopyButton(targetLink));
    }
  },
};

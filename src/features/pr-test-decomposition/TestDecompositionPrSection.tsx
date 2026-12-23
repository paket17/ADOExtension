import { useQuery } from '@tanstack/react-query';
import { useCallback, useState } from 'react';
import {
  fetchAssignedPullRequests,
  fetchPrArtifactStats,
  fetchPrThreadsSummary,
} from '../../tfs/api';
import { getCurrentUserId } from '../../tfs/context';
import type { GitPullRequest, PrReviewer, PrThreadsSummary } from '../../tfs/types';
import {
  formatFailedBuildsLabel,
  formatFailedBuildsTooltip,
  getPrFailedBuildsCached,
  hasBlockingFailedBuild,
  type FailedPrBuild,
} from '../pr-build-status/build-status';
import {
  formatPrStatUpdates,
  formatRelativeTime,
  getIdentityAvatarUrl,
  getReviewerVoteMeta,
  loadCollapsedState,
  mapWithConcurrency,
  saveCollapsedState,
  stripRefsPrefix,
} from './utils';

export interface TestDecompositionPrSectionProps {
  collection: string;
  targetProject?: string;
  targetRepository?: string;
}

interface PrRowItem {
  pr: GitPullRequest;
  summary: PrThreadsSummary;
  newThreadsCount?: Record<string, number> | null;
  failedBuilds: FailedPrBuild[];
}

const THREADS_CONCURRENCY = 5;
const PR_SECTION_STALE_TIME_MS = 60_000;

function ReviewerAvatar({ reviewer }: { reviewer: PrReviewer }) {
  const displayName = reviewer.displayName ?? 'Reviewer';
  const avatarUrl = getIdentityAvatarUrl(reviewer);
  const voteMeta = getReviewerVoteMeta(reviewer.vote);
  const titleText = voteMeta ? `${displayName} — ${voteMeta.label}` : displayName;

  return (
    <div className="pr-reviewer relative">
      <div>
        <div className="bolt-coin flex-noshrink size24" title={titleText}>
          {avatarUrl ? (
            <img className="bolt-coin-content using-image size24" src={avatarUrl} alt="" />
          ) : (
            <div className="bolt-coin-content size24 flex-row flex-center">
              {displayName.slice(0, 1).toUpperCase()}
            </div>
          )}
        </div>
      </div>
      {voteMeta && (
        <span className="fluent-icons-enabled">
          <span
            aria-hidden="true"
            className={`repos-pr-reviewer-vote absolute flex-noshrink fabric-icon ${voteMeta.iconClass}`}
          />
        </span>
      )}
    </div>
  );
}

function PrRow({
  item,
  index,
  total,
  collection,
  targetProject,
  targetRepository,
}: {
  item: PrRowItem;
  index: number;
  total: number;
  collection: string;
  targetProject: string;
  targetRepository: string;
}) {
  const { pr, summary, newThreadsCount, failedBuilds } = item;
  const failedIsBlocking = hasBlockingFailedBuild(failedBuilds);
  const updatesText = formatPrStatUpdates(newThreadsCount);
  // Как в нативном ADO: newThreadsCount === null означает, что PR ещё ни разу не открывался пользователем
  const isMarked = newThreadsCount === null || updatesText !== null;
  const authorName = pr.createdBy?.displayName ?? 'Unknown';
  const avatarUrl = getIdentityAvatarUrl(pr.createdBy);
  const targetBranch = stripRefsPrefix(pr.targetRefName);
  const updatedIso = summary.lastUpdatedDate ?? pr.creationDate;
  const relativeTime = formatRelativeTime(updatedIso);
  const activeLabels = (pr.labels ?? []).filter((l) => l.active !== false && l.name);
  const reviewers = pr.reviewers ?? [];
  const prHref = `/${collection}/${targetProject}/_git/${targetRepository}/pullrequest/${pr.pullRequestId}`;
  const updatedNode = relativeTime ? (
    <div title={updatedIso}>
      Updated{' '}
      <span className="text-ellipsis" aria-label={updatedIso}>
        <time className="bolt-time-item white-space-nowrap" dateTime={updatedIso}>
          {relativeTime}
        </time>
      </span>
    </div>
  ) : null;

  return (
    <tr
      role="row"
      aria-rowindex={index + 1}
      aria-setsize={total}
      className={`${isMarked ? 'bolt-list-row-marked ' : ''}bolt-table-row bolt-list-row single-click-activation v-align-middle selectable-text${
        index === 0 ? ' first-row' : ''
      }`}
      tabIndex={index === 0 ? 0 : -1}
      onClick={(e) => {
        if ((e.target as Element | null)?.closest('a')) return;
        if (window.getSelection()?.toString()) return;
        if (e.ctrlKey || e.metaKey) {
          window.open(prHref, '_blank', 'noopener');
          return;
        }
        window.location.href = prHref;
      }}
      onAuxClick={(e) => {
        if ((e.target as Element | null)?.closest('a')) return;
        if (e.button === 1) {
          e.preventDefault();
          window.open(prHref, '_blank', 'noopener');
        }
      }}
      onKeyDown={(e) => {
        if ((e.target as Element | null)?.closest('a')) return;
        if (e.key === 'Enter') {
          window.location.href = prHref;
        }
      }}
    >
      <td
        aria-hidden="true"
        className="bolt-table-cell-compact bolt-table-cell bolt-list-cell bolt-table-spacer-cell"
        role="presentation"
      />
      <td
        aria-colindex={1}
        data-column-index={0}
        className="bolt-table-cell bolt-list-cell cc-pr-td-cell-creator"
        role="gridcell"
      >
        <div className="bolt-table-cell-content flex-row flex-center">
          <div>
            <div className="bolt-coin flex-noshrink size32" title={authorName}>
              {avatarUrl ? (
                <img className="bolt-coin-content using-image size32" src={avatarUrl} alt="" />
              ) : (
                <div className="bolt-coin-content size32 flex-row flex-center">
                  {authorName.slice(0, 1).toUpperCase()}
                </div>
              )}
            </div>
          </div>
        </div>
      </td>
      <td
        aria-colindex={2}
        data-column-index={1}
        className="bolt-table-two-line-cell bolt-table-cell bolt-list-cell"
        role="gridcell"
      >
        <div className="bolt-table-cell-content flex-column">
          <div className="bolt-table-two-line-cell-item flex-row scroll-hidden">
            <a
              href={prHref}
              className={`body-l flex-self-center text-ellipsis cc-pr-td-title-link${
                isMarked ? ' font-weight-semibold' : ''
              }`}
            >
              {pr.title}
            </a>
            {failedBuilds.length > 0 && (
              <span className="cc-pr-build-badge-group">
                <span
                  className={`cc-pr-build-badge${failedIsBlocking ? '' : ' is-optional'}`}
                  title={formatFailedBuildsTooltip(failedBuilds)}
                >
                  <span aria-hidden="true" className="fabric-icon ms-Icon--StatusErrorFull" />
                  <span>{formatFailedBuildsLabel(failedBuilds)}</span>
                </span>
              </span>
            )}
            {activeLabels.length > 0 && (
              <div style={{ overflow: 'hidden' }}>
                <div className="margin-left-8 bolt-pill-group flex-row overflow-fade">
                  <div className="bolt-pill-overflow flex-row">
                    <div className="bolt-pill-group-inner flex-row">
                      {activeLabels.map((label) => (
                        <div
                          key={label.id ?? label.name}
                          className="bolt-pill flex-row flex-center standard compact"
                        >
                          <div className="bolt-pill-content text-ellipsis" role="presentation">
                            <span>{label.name}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
          <div className="bolt-table-two-line-cell-item flex-row scroll-hidden">
            <div className="secondary-text body-s text-ellipsis">
              <span>
                {authorName} request !{pr.pullRequestId} into{' '}
                <span className="fluent-icons-enabled">
                  <span
                    aria-hidden="true"
                    className="flex-noshrink fabric-icon ms-Icon--OpenSource"
                  />
                </span>
                <span className="monospaced-xs padding-horizontal-4">{targetBranch}</span>
              </span>
            </div>
          </div>
        </div>
      </td>
      <td
        aria-colindex={3}
        data-column-index={2}
        className="bolt-table-cell bolt-list-cell cc-pr-td-cell-reviewers"
        role="gridcell"
      >
        <div className="bolt-table-cell-content flex-row flex-center">
          {reviewers.length > 0 && (
            <div className="flex-row flex-center rhythm-horizontal-8">
              {reviewers.map((reviewer, idx) => (
                <ReviewerAvatar key={reviewer.id ?? idx} reviewer={reviewer} />
              ))}
            </div>
          )}
        </div>
      </td>
      <td
        aria-colindex={4}
        data-column-index={3}
        className="bolt-table-cell bolt-list-cell cc-pr-td-cell-comments"
        role="gridcell"
      >
        <div className="bolt-table-cell-content flex-row flex-center">
          <div
            className={`flex-row flex-center${summary.commentCount === 0 ? ' secondary-text' : ''}`}
          >
            <span className="fluent-icons-enabled">
              <span
                aria-hidden="true"
                className="flex-noshrink fabric-icon ms-Icon--ActivityFeed"
              />
            </span>
            <span className="repos-pr-list-comment-count">{summary.commentCount}</span>
          </div>
        </div>
      </td>
      <td
        aria-colindex={5}
        data-column-index={4}
        className={
          updatesText
            ? 'bolt-table-two-line-cell bolt-table-cell bolt-list-cell cc-pr-td-cell-updated'
            : 'bolt-table-cell bolt-list-cell cc-pr-td-cell-updated'
        }
        role="gridcell"
      >
        {updatesText ? (
          <div className="repos-pr-list-updates bolt-table-cell-content flex-column">
            <div className="bolt-table-two-line-cell-item flex-row scroll-hidden">
              <div className="text-ellipsis font-weight-semibold">{updatesText}</div>
            </div>
            <div className="bolt-table-two-line-cell-item flex-row scroll-hidden">
              {updatedNode}
            </div>
          </div>
        ) : (
          <div className="bolt-table-cell-content flex-row flex-center">{updatedNode}</div>
        )}
      </td>
      <td
        aria-colindex={6}
        data-column-index={5}
        className="bolt-table-cell-side-action bolt-table-cell bolt-list-cell col-5"
      />
      <td
        aria-hidden="true"
        className="bolt-table-cell-compact bolt-table-cell bolt-list-cell bolt-table-spacer-cell"
        role="presentation"
      />
    </tr>
  );
}

export function TestDecompositionPrSection({
  collection,
  targetProject = 'Tools',
  targetRepository = 'test-decomposition',
}: TestDecompositionPrSectionProps) {
  const storageKey = `ado-ext:pr-section-collapsed:${collection}/${targetProject}/${targetRepository}`;
  const [collapsed, setCollapsed] = useState(() => loadCollapsedState(storageKey));

  const toggleCollapsed = useCallback(() => {
    setCollapsed((prev) => {
      const next = !prev;
      saveCollapsedState(storageKey, next);
      return next;
    });
  }, [storageKey]);

  const {
    data: items = [],
    isPending,
    isFetching,
    error,
    refetch,
  } = useQuery({
    queryKey: ['pr-section', collection, targetProject, targetRepository],
    staleTime: PR_SECTION_STALE_TIME_MS,
    queryFn: async (): Promise<PrRowItem[]> => {
      const userId = await getCurrentUserId();
      const prs = await fetchAssignedPullRequests(
        collection,
        targetProject,
        targetRepository,
        userId,
      );

      const projectId = prs.find((pr) => pr.repository?.project?.id)?.repository?.project?.id;
      const statsMap = projectId
        ? await fetchPrArtifactStats(collection, projectId, prs).catch((err) => {
            console.warn('[ado-ext:pr-test-decomposition]', err);
            return null;
          })
        : null;

      return mapWithConcurrency(
        prs,
        THREADS_CONCURRENCY,
        async (pr): Promise<PrRowItem> => {
          const prProjectId = pr.repository?.project?.id;
          const failedBuildsPromise = prProjectId
            ? getPrFailedBuildsCached(collection, targetProject, prProjectId, pr.pullRequestId)
            : Promise.resolve<FailedPrBuild[]>([]);

          const stats = statsMap?.get(pr.pullRequestId);
          if (stats) {
            return {
              pr,
              summary: {
                commentCount: stats.commentsCount,
                lastUpdatedDate: stats.lastUpdatedDate ?? pr.creationDate,
              },
              newThreadsCount: stats.newThreadsCount,
              failedBuilds: await failedBuildsPromise,
            };
          }

          try {
            const [summary, failedBuilds] = await Promise.all([
              fetchPrThreadsSummary(collection, targetProject, targetRepository, pr.pullRequestId),
              failedBuildsPromise,
            ]);
            return { pr, summary, failedBuilds };
          } catch {
            return {
              pr,
              summary: { commentCount: 0, lastUpdatedDate: pr.creationDate },
              failedBuilds: await failedBuildsPromise,
            };
          }
        },
      );
    },
  });

  const errorMessage =
    error instanceof Error ? error.message : error ? 'Failed to load pull requests' : null;
  const sectionTitle = `${targetRepository} — Assigned to me`;

  return (
    <>
      <div className="flex-row">
        <button
          type="button"
          aria-label={`${collapsed ? 'Expand' : 'Collapse'} section ${sectionTitle}`}
          className="bolt-card-expand-button flex-self-start repos-pr-section-expand-button bolt-button bolt-icon-button enabled subtle icon-only bolt-focus-treatment"
          onClick={toggleCollapsed}
        >
          <span className="fluent-icons-enabled">
            <span
              aria-hidden="true"
              className={`left-icon flex-noshrink fabric-icon small ${
                collapsed ? 'ms-Icon--ChevronRightMed' : 'ms-Icon--ChevronDownMed'
              }`}
            />
          </span>
        </button>

        <div className="flex-grow bolt-card-header repos-pr-section-header scroll-hidden bolt-header flex-row flex-noshrink flex-start bolt-default-horizontal-spacing bolt-header-default">
          <div className="bolt-header-content-area flex-row flex-grow flex-self-stretch">
            <div className="bolt-header-title-area flex-column flex-grow scroll-hidden">
              <div className="bolt-header-title-row flex-row flex-baseline">
                <div aria-level={1} className="bolt-header-title body-xl m" role="heading">
                  <div className="repos-pr-section-header-title flex-row">
                    <span className="text-ellipsis">{sectionTitle}</span>
                    {!isPending && !errorMessage && (
                      <div className="margin-left-8 bolt-pill flex-row flex-center standard regular">
                        <div className="bolt-pill-content text-ellipsis" role="presentation">
                          {items.length}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>

            <div className="cc-pr-td-header-actions">
              <button
                type="button"
                title="Refresh"
                aria-label="Refresh pull requests"
                disabled={isFetching}
                className="bolt-button bolt-icon-button enabled subtle icon-only bolt-focus-treatment"
                onClick={() => void refetch()}
              >
                <span className="fluent-icons-enabled">
                  <span
                    aria-hidden="true"
                    className="left-icon flex-noshrink fabric-icon ms-Icon--Refresh small"
                  />
                </span>
              </button>
            </div>
          </div>
        </div>
      </div>

      {!collapsed && (
        <div className="bolt-card-content flex-row flex-grow">
          <div className="flex-column scroll-hidden flex-grow">
            {isPending && (
              <div className="cc-pr-td-status body-m">Loading pull requests...</div>
            )}

            {!isPending && errorMessage && (
              <div className="cc-pr-td-status cc-pr-td-error body-m">
                <span>Error: {errorMessage}</span>
                <button
                  type="button"
                  className="bolt-button enabled bolt-focus-treatment"
                  onClick={() => void refetch()}
                >
                  <span className="bolt-button-text body-m">Retry</span>
                </button>
              </div>
            )}

            {!isPending && !errorMessage && items.length === 0 && (
              <div className="cc-pr-td-status body-m">
                No active pull requests assigned to you
              </div>
            )}

            {!isPending && !errorMessage && items.length > 0 && (
              <div className="cc-pr-td-table-container bolt-table-container flex-grow h-scroll-hidden">
                <table
                  aria-label="Pull request table"
                  aria-colcount={6}
                  className="cc-pr-td-table repos-pr-list bolt-table bolt-table-show-lines bolt-list body-m relative scroll-hidden"
                  role="grid"
                >
                  <colgroup>
                    <col style={{ width: '8px' }} />
                    <col className="cc-pr-td-col-creator" style={{ width: '3rem' }} />
                    <col />
                    <col className="cc-pr-td-col-reviewers" style={{ width: '10rem' }} />
                    <col className="cc-pr-td-col-comments" style={{ width: '4rem' }} />
                    <col className="cc-pr-td-col-updated" />
                    <col style={{ width: '2.625rem' }} />
                    <col style={{ width: '8px' }} />
                  </colgroup>
                  <tbody>
                    {items.map((item, index) => (
                      <PrRow
                        key={item.pr.pullRequestId}
                        item={item}
                        index={index}
                        total={items.length}
                        collection={collection}
                        targetProject={targetProject}
                        targetRepository={targetRepository}
                      />
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}

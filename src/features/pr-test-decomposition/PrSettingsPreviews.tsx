import type { ReactNode } from 'react';
import type { RepoRef } from './settings';

function PreviewPrRow({
  title,
  prId,
  commentCount = 2,
  badges,
}: {
  title: string;
  prId: number;
  commentCount?: number;
  badges?: ReactNode;
}) {
  return (
    <table className="cc-pr-td-table repos-pr-list bolt-table bolt-list body-m cc-pr-settings-mock-table">
      <colgroup>
        <col style={{ width: '8px' }} />
        <col style={{ width: '3rem' }} />
        <col />
        <col style={{ width: '3.25rem' }} />
      </colgroup>
      <tbody>
        <tr className="bolt-table-row bolt-list-row v-align-middle first-row">
          <td
            aria-hidden="true"
            className="bolt-table-cell-compact bolt-table-cell bolt-list-cell bolt-table-spacer-cell"
            role="presentation"
          />
          <td className="bolt-table-cell bolt-list-cell">
            <div className="bolt-table-cell-content flex-row flex-center">
              <div className="bolt-coin flex-noshrink size32" aria-hidden="true">
                <div className="bolt-coin-content size32 flex-row flex-center">A</div>
              </div>
            </div>
          </td>
          <td className="bolt-table-two-line-cell bolt-table-cell bolt-list-cell">
            <div className="bolt-table-cell-content flex-column">
              <div className="bolt-table-two-line-cell-item flex-row scroll-hidden">
                <span className="body-l flex-self-center text-ellipsis">{title}</span>
                {badges}
              </div>
              <div className="bolt-table-two-line-cell-item flex-row scroll-hidden">
                <div className="secondary-text body-s text-ellipsis">
                  <span>
                    Another request !{prId} into{' '}
                    <span className="fluent-icons-enabled">
                      <span
                        aria-hidden="true"
                        className="flex-noshrink fabric-icon ms-Icon--OpenSource"
                      />
                    </span>
                    <span className="monospaced-xs padding-horizontal-4">main</span>
                  </span>
                </div>
              </div>
            </div>
          </td>
          <td className="bolt-table-cell bolt-list-cell">
            <div className="bolt-table-cell-content flex-row flex-center">
              <div className="flex-row flex-center">
                <span className="fluent-icons-enabled">
                  <span
                    aria-hidden="true"
                    className="flex-noshrink fabric-icon ms-Icon--ActivityFeed"
                  />
                </span>
                <span className="repos-pr-list-comment-count">{commentCount}</span>
              </div>
            </div>
          </td>
        </tr>
      </tbody>
    </table>
  );
}

export function SectionsPreview({ firstRepo }: { firstRepo: RepoRef | undefined }) {
  const repoName = firstRepo ? firstRepo.repository : 'Autotests';
  const sectionTitle = `${repoName} — Assigned to me`;

  return (
    <div className="cc-pr-settings-preview" aria-label="Пример внешнего вида">
      <div className="cc-pr-settings-preview-label">Как это будет выглядеть на вкладке Mine</div>
      <div className="bolt-card flex-column cc-pr-settings-preview-card">
        <div className="flex-row">
          <span
            aria-hidden="true"
            className="bolt-card-expand-button flex-self-start repos-pr-section-expand-button bolt-button bolt-icon-button subtle icon-only"
          >
            <span className="fluent-icons-enabled">
              <span className="left-icon flex-noshrink fabric-icon small ms-Icon--ChevronDownMed" />
            </span>
          </span>
          <div className="flex-grow bolt-card-header repos-pr-section-header scroll-hidden bolt-header flex-row flex-noshrink flex-start bolt-default-horizontal-spacing bolt-header-default">
            <div className="bolt-header-content-area flex-row flex-grow flex-self-stretch">
              <div className="bolt-header-title-area flex-column flex-grow scroll-hidden">
                <div className="bolt-header-title-row flex-row flex-baseline">
                  <div className="bolt-header-title body-xl m">
                    <div className="repos-pr-section-header-title flex-row">
                      <span className="text-ellipsis">{sectionTitle}</span>
                      <div className="margin-left-8 bolt-pill flex-row flex-center standard regular">
                        <div className="bolt-pill-content text-ellipsis">1</div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
        <div className="bolt-card-content flex-row flex-grow">
          <PreviewPrRow title="Обновить тесты согласования" prId={4821} commentCount={2} />
        </div>
      </div>
    </div>
  );
}

export function TestPrBadgesPreview() {
  return (
    <div className="cc-pr-settings-preview" aria-label="Пример внешнего вида">
      <div className="cc-pr-settings-preview-label">Как это будет выглядеть в строке PR</div>
      <div className="bolt-card flex-column cc-pr-settings-preview-card">
        <PreviewPrRow
          title="Добавить экспорт в PDF"
          prId={1024}
          commentCount={3}
          badges={
            <span className="cc-pr-test-link-group">
              <span className="cc-pr-test-link-badge is-test-pr" title="Test PR">
                <span aria-hidden="true" className="fabric-icon ms-Icon--TestBeaker" />
                <span>!4821</span>
              </span>
              <span className="cc-pr-test-link-badge is-test-pr is-draft" title="Draft test PR">
                <span aria-hidden="true" className="fabric-icon ms-Icon--TestBeaker" />
                <span>!4830</span>
              </span>
            </span>
          }
        />
      </div>
      <div className="cc-pr-settings-preview-legend">
        <span>пунктир — draft</span>
      </div>
    </div>
  );
}

export function TestPlanBadgesPreview({ firstProject }: { firstProject: string | undefined }) {
  const planName = firstProject ? `${firstProject} · Release` : 'Release 4.12';

  return (
    <div className="cc-pr-settings-preview" aria-label="Пример внешнего вида">
      <div className="cc-pr-settings-preview-label">Как это будет выглядеть в строке PR</div>
      <div className="bolt-card flex-column cc-pr-settings-preview-card">
        <PreviewPrRow
          title="Добавить экспорт в PDF"
          prId={1024}
          commentCount={3}
          badges={
            <span className="cc-pr-test-link-group">
              <span className="cc-pr-test-link-badge is-plan" title="Test Plan suite">
                <span aria-hidden="true" className="fabric-icon ms-Icon--TestPlan" />
                <span>{planName}</span>
              </span>
            </span>
          }
        />
      </div>
      <div className="cc-pr-settings-preview-legend">
        <span>Берётся самый новый активный план проекта</span>
      </div>
    </div>
  );
}

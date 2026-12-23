import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import {
  SectionsPreview,
  TestPlanBadgesPreview,
  TestPrBadgesPreview,
} from './PrSettingsPreviews';
import { collectionReposQueryOptions } from './test-pr-links';
import {
  formatRepoRef,
  getSourcesForRepo,
  getTestLinkReposForRepo,
  getTestPlanProjectsForRepo,
  isSameRepo,
  loadPrExtraSettings,
  parseRepoInput,
  repoKey,
  savePrExtraSettings,
  withRepoSources,
  withRepoTestLinks,
  withRepoTestPlanProjects,
  type PrExtraSectionsSettings,
  type RepoRef,
} from './settings';

export interface PrSettingsModalProps {
  collection: string;
  currentRepo: RepoRef | null;
  onClose: () => void;
}

function getAllConfiguredKeys(settings: PrExtraSectionsSettings): string[] {
  return [
    ...new Set([
      ...Object.keys(settings.rules),
      ...Object.keys(settings.testLinkRules),
      ...Object.keys(settings.testPlanProjects),
    ]),
  ];
}

function getFirstConfiguredRepo(settings: PrExtraSectionsSettings): RepoRef | null {
  for (const key of getAllConfiguredKeys(settings)) {
    const parsed = parseRepoInput(key);
    if (parsed) return parsed;
  }
  return null;
}

type SettingsTab = 'sections' | 'test-prs' | 'test-plans';

const projectKey = (project: string): string => project.toLowerCase();
const projectLabel = (project: string): string => project;

function toggleByKey<T>(
  list: readonly T[],
  target: T,
  toKey: (item: T) => string,
): T[] {
  const key = toKey(target);
  const exists = list.some((item) => toKey(item) === key);
  return exists ? list.filter((item) => toKey(item) !== key) : [...list, target];
}

function filterCandidateRepos(
  repos: readonly RepoRef[],
  targetRepo: RepoRef,
  queryRaw: string,
): RepoRef[] {
  const query = queryRaw.trim().toLowerCase();
  return repos.filter((repo) => {
    if (isSameRepo(repo, targetRepo)) return false;
    if (!query) return true;
    return formatRepoRef(repo).toLowerCase().includes(query);
  });
}

function areStringListsEqual(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const setA = new Set(a.map((item) => item.toLowerCase()));
  return b.every((item) => setA.has(item.toLowerCase()));
}

function areRuleMapsEqual<T>(
  a: Record<string, readonly T[]>,
  b: Record<string, readonly T[]>,
  toKey: (item: T) => string,
): boolean {
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  return keysA.every((key) => {
    const listA = a[key];
    const listB = b[key];
    if (!listA || !listB) return false;
    return areStringListsEqual(listA.map(toKey), listB.map(toKey));
  });
}

function areSettingsEqual(a: PrExtraSectionsSettings, b: PrExtraSectionsSettings): boolean {
  return (
    areRuleMapsEqual(a.rules, b.rules, repoKey) &&
    areRuleMapsEqual(a.testLinkRules, b.testLinkRules, repoKey) &&
    areRuleMapsEqual(a.testPlanProjects, b.testPlanProjects, projectKey)
  );
}

function ChecklistPicker<T>({
  items,
  selected,
  getKey,
  getLabel,
  search,
  onSearchChange,
  onToggle,
  onClear,
  placeholder,
  groupLabel,
  emptySelectedText,
  loading,
  error,
}: {
  items: readonly T[];
  selected: readonly T[];
  getKey: (item: T) => string;
  getLabel: (item: T) => string;
  search: string;
  onSearchChange: (value: string) => void;
  onToggle: (item: T) => void;
  onClear: () => void;
  placeholder: string;
  groupLabel: string;
  emptySelectedText: string;
  loading: boolean;
  error: string | null;
}) {
  const selectedKeys = useMemo(() => new Set(selected.map(getKey)), [selected, getKey]);

  return (
    <div className="cc-pr-settings-picker-wrap">
      <div className="cc-pr-settings-selected-bar">
        {selected.length > 0 ? (
          <>
            <div className="cc-pr-settings-chips">
              {selected.map((item) => {
                const label = getLabel(item);
                return (
                  <span key={getKey(item)} className="cc-pr-settings-chip">
                    <span>{label}</span>
                    <button
                      type="button"
                      aria-label={`Удалить ${label}`}
                      className="cc-pr-settings-chip-remove"
                      onClick={() => onToggle(item)}
                    >
                      ×
                    </button>
                  </span>
                );
              })}
            </div>
            <button
              type="button"
              className="cc-pr-settings-clear-btn"
              onClick={onClear}
            >
              Сбросить
            </button>
          </>
        ) : (
          <div className="cc-pr-settings-empty-note">{emptySelectedText}</div>
        )}
      </div>

      <div className="cc-pr-settings-picker">
        <input
          type="search"
          value={search}
          placeholder={placeholder}
          className="cc-pr-settings-input"
          onChange={(e) => onSearchChange(e.target.value)}
        />

        {error && (
          <div className="cc-pr-settings-list-status cc-pr-settings-error">
            Не удалось загрузить список ({error})
          </div>
        )}

        {loading ? (
          <div className="cc-pr-settings-list-status">Загрузка списка из TFS...</div>
        ) : (!error || items.length > 0) && (
          <div className="cc-pr-settings-repo-list" role="group" aria-label={groupLabel}>
            {items.length === 0 ? (
              <div className="cc-pr-settings-list-status">Ничего не найдено</div>
            ) : (
              items.map((item) => {
                const key = getKey(item);
                return (
                  <label key={key} className="cc-pr-settings-repo-item">
                    <input
                      type="checkbox"
                      checked={selectedKeys.has(key)}
                      onChange={() => onToggle(item)}
                    />
                    <span className="cc-pr-settings-repo-name">{getLabel(item)}</span>
                  </label>
                );
              })
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export function PrSettingsModal({ collection, currentRepo, onClose }: PrSettingsModalProps) {
  const [initialSettings] = useState<PrExtraSectionsSettings>(() => loadPrExtraSettings());
  const [draft, setDraft] = useState<PrExtraSectionsSettings>(initialSettings);
  const [targetRepo, setTargetRepo] = useState<RepoRef | null>(
    () => currentRepo ?? getFirstConfiguredRepo(initialSettings),
  );
  const [activeTab, setActiveTab] = useState<SettingsTab>('sections');
  const [targetPickerOpen, setTargetPickerOpen] = useState(() => targetRepo === null);

  const [targetSearch, setTargetSearch] = useState('');
  const [sourceSearch, setSourceSearch] = useState('');
  const [testLinkSearch, setTestLinkSearch] = useState('');
  const [testPlanProjectSearch, setTestPlanProjectSearch] = useState('');

  const {
    data: availableRepos = [],
    isPending: loadingRepos,
    error: reposQueryError,
  } = useQuery({
    ...collectionReposQueryOptions(collection),
    select: (repos): RepoRef[] =>
      repos
        .filter((r) => Boolean(r.project?.name))
        .map((r) => ({ project: r.project!.name!, repository: r.name })),
  });
  const reposError =
    reposQueryError instanceof Error
      ? reposQueryError.message
      : reposQueryError
        ? 'Ошибка загрузки'
        : null;

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape') return;
      if (targetPickerOpen) {
        setTargetPickerOpen(false);
        return;
      }
      onClose();
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose, targetPickerOpen]);

  const selectedSources = useMemo(
    () => (targetRepo ? getSourcesForRepo(targetRepo, draft) : []),
    [targetRepo, draft],
  );
  const selectedTestRepos = useMemo(
    () => (targetRepo ? getTestLinkReposForRepo(targetRepo, draft) : []),
    [targetRepo, draft],
  );
  const selectedTestPlanProjects = useMemo(
    () => (targetRepo ? getTestPlanProjectsForRepo(targetRepo, draft) : []),
    [targetRepo, draft],
  );

  const isDirty = useMemo(
    () => !areSettingsEqual(draft, initialSettings),
    [draft, initialSettings],
  );

  const allConfiguredKeys = useMemo(() => getAllConfiguredKeys(draft), [draft]);

  const availableProjects = useMemo(() => {
    const names = new Map<string, string>();
    for (const repo of availableRepos) {
      names.set(repo.project.toLowerCase(), repo.project);
    }
    for (const project of selectedTestPlanProjects) {
      names.set(project.toLowerCase(), project);
    }
    return Array.from(names.values()).sort((a, b) => a.localeCompare(b));
  }, [availableRepos, selectedTestPlanProjects]);

  const filteredProjects = useMemo(() => {
    const query = testPlanProjectSearch.trim().toLowerCase();
    if (!query) return availableProjects;
    return availableProjects.filter((project) => project.toLowerCase().includes(query));
  }, [availableProjects, testPlanProjectSearch]);

  const targetOptionsMap = useMemo(() => {
    const map = new Map<string, RepoRef>();
    if (currentRepo) map.set(repoKey(currentRepo), currentRepo);
    if (targetRepo) map.set(repoKey(targetRepo), targetRepo);
    for (const key of allConfiguredKeys) {
      const parsed = parseRepoInput(key);
      if (parsed) map.set(repoKey(parsed), parsed);
    }
    for (const repo of availableRepos) {
      map.set(repoKey(repo), repo);
    }
    return map;
  }, [availableRepos, currentRepo, targetRepo, allConfiguredKeys]);

  const targetOptions = useMemo(() => {
    return Array.from(targetOptionsMap.values()).sort((a, b) =>
      formatRepoRef(a).localeCompare(formatRepoRef(b)),
    );
  }, [targetOptionsMap]);

  const filteredTargetOptions = useMemo(() => {
    const query = targetSearch.trim().toLowerCase();
    if (!query) return targetOptions;
    return targetOptions.filter((repo) => formatRepoRef(repo).toLowerCase().includes(query));
  }, [targetOptions, targetSearch]);

  const configuredTargets = useMemo(() => {
    return allConfiguredKeys
      .map((key) => {
        const parsed = parseRepoInput(key);
        const repo = parsed ? (targetOptionsMap.get(repoKey(parsed)) ?? parsed) : null;
        const count =
          (draft.rules[key]?.length ?? 0) +
          (draft.testLinkRules[key]?.length ?? 0) +
          (draft.testPlanProjects[key]?.length ?? 0);
        return { repo, count };
      })
      .filter((item): item is { repo: RepoRef; count: number } => Boolean(item.repo));
  }, [allConfiguredKeys, draft.rules, draft.testLinkRules, draft.testPlanProjects, targetOptionsMap]);

  const hasOtherConfiguredTargets = configuredTargets.some(
    ({ repo }) => !targetRepo || !isSameRepo(repo, targetRepo),
  );

  const filteredSourceRepos = useMemo(
    () => (targetRepo ? filterCandidateRepos(availableRepos, targetRepo, sourceSearch) : []),
    [availableRepos, sourceSearch, targetRepo],
  );
  const filteredTestLinkRepos = useMemo(
    () => (targetRepo ? filterCandidateRepos(availableRepos, targetRepo, testLinkSearch) : []),
    [availableRepos, testLinkSearch, targetRepo],
  );

  function selectTargetRepo(repo: RepoRef) {
    setTargetRepo(repo);
    setTargetPickerOpen(false);
    setTargetSearch('');
    setSourceSearch('');
    setTestLinkSearch('');
    setTestPlanProjectSearch('');
  }

  function handleSave() {
    savePrExtraSettings(draft);
    onClose();
  }

  const tabs: Array<{ id: SettingsTab; label: string; count: number }> = [
    { id: 'sections', label: 'Секции PR', count: selectedSources.length },
    { id: 'test-prs', label: 'PR с тестами', count: selectedTestRepos.length },
    { id: 'test-plans', label: 'Test Plans', count: selectedTestPlanProjects.length },
  ];

  const isCurrentTarget = Boolean(targetRepo && currentRepo && isSameRepo(targetRepo, currentRepo));

  return (
    <div
      className="cc-pr-settings-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Настройки списка PR"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="cc-pr-settings-modal bolt-card depth-16">
        <div className="cc-pr-settings-header">
          <h2 className="cc-pr-settings-title">Настройки списка PR</h2>
          <button
            type="button"
            aria-label="Закрыть настройки"
            className="bolt-button bolt-icon-button enabled subtle icon-only bolt-focus-treatment"
            onClick={onClose}
          >
            <span className="fluent-icons-enabled">
              <span aria-hidden="true" className="fabric-icon ms-Icon--Cancel small" />
            </span>
          </button>
        </div>

        <div className="cc-pr-settings-target-bar">
          <div className="cc-pr-settings-target-row">
            <span className="cc-pr-settings-target-label">Для репозитория:</span>
            <span className="cc-pr-settings-target-name">
              {targetRepo ? formatRepoRef(targetRepo) : 'не выбран'}
              {isCurrentTarget && <span className="cc-pr-settings-target-badge">текущий</span>}
            </span>
            <div className="cc-pr-settings-target-actions">
              {currentRepo && !isCurrentTarget && (
                <button
                  type="button"
                  className="cc-pr-settings-link-btn"
                  onClick={() => selectTargetRepo(currentRepo)}
                >
                  К текущему
                </button>
              )}
              <button
                type="button"
                className="cc-pr-settings-link-btn"
                aria-expanded={targetPickerOpen}
                onClick={() => setTargetPickerOpen((prev) => !prev)}
              >
                {targetPickerOpen ? 'Скрыть' : targetRepo ? 'Сменить' : 'Выбрать'}
              </button>
            </div>
          </div>

          {hasOtherConfiguredTargets && !targetPickerOpen && (
            <div className="cc-pr-settings-target-shortcuts">
              <span className="cc-pr-settings-target-shortcuts-label">Настроены:</span>
              <div className="cc-pr-settings-chips">
                {configuredTargets.map(({ repo, count }) => {
                  const active = Boolean(targetRepo && isSameRepo(repo, targetRepo));
                  return (
                    <button
                      key={repoKey(repo)}
                      type="button"
                      className={`cc-pr-settings-chip cc-pr-settings-chip-btn ${
                        active ? 'is-active' : ''
                      }`}
                      onClick={() => selectTargetRepo(repo)}
                    >
                      {formatRepoRef(repo)} · {count}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {targetPickerOpen && (
            <div className="cc-pr-settings-picker cc-pr-settings-target-picker">
              <input
                type="search"
                value={targetSearch}
                placeholder="Найти репозиторий..."
                className="cc-pr-settings-input"
                autoFocus
                onChange={(e) => setTargetSearch(e.target.value)}
              />
              {reposError && (
                <div className="cc-pr-settings-list-status cc-pr-settings-error">
                  Не удалось загрузить список из TFS ({reposError})
                </div>
              )}
              {loadingRepos ? (
                <div className="cc-pr-settings-list-status">Загрузка репозиториев...</div>
              ) : (
                <div
                  className="cc-pr-settings-repo-list cc-pr-settings-repo-list-compact"
                  role="radiogroup"
                  aria-label="Целевой репозиторий"
                >
                  {filteredTargetOptions.length === 0 ? (
                    <div className="cc-pr-settings-list-status">Ничего не найдено</div>
                  ) : (
                    filteredTargetOptions.map((repo) => {
                      const selected = Boolean(targetRepo && isSameRepo(repo, targetRepo));
                      return (
                        <label
                          key={repoKey(repo)}
                          className={`cc-pr-settings-repo-item ${selected ? 'is-selected' : ''}`}
                        >
                          <input
                            type="radio"
                            name="cc-pr-settings-target"
                            checked={selected}
                            onChange={() => selectTargetRepo(repo)}
                          />
                          <span className="cc-pr-settings-repo-name">
                            {formatRepoRef(repo)}
                            {currentRepo && isSameRepo(repo, currentRepo) ? ' (текущий)' : ''}
                          </span>
                        </label>
                      );
                    })
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {!targetRepo ? (
          <div className="cc-pr-settings-body">
            <div className="cc-pr-settings-empty-note">
              Выберите репозиторий выше, для которого хотите настроить список PR.
            </div>
          </div>
        ) : (
          <>
            <div className="cc-pr-settings-tabs" role="tablist" aria-label="Разделы настроек">
              {tabs.map((tab) => {
                const active = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    id={`cc-pr-settings-tab-${tab.id}`}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    aria-controls="cc-pr-settings-tabpanel"
                    className={`cc-pr-settings-tab ${active ? 'is-active' : ''}`}
                    onClick={() => setActiveTab(tab.id)}
                  >
                    <span>{tab.label}</span>
                    {tab.count > 0 && <span className="cc-pr-settings-tab-count">{tab.count}</span>}
                  </button>
                );
              })}
            </div>

            <div
              id="cc-pr-settings-tabpanel"
              className="cc-pr-settings-body"
              role="tabpanel"
              aria-labelledby={`cc-pr-settings-tab-${activeTab}`}
            >
              {activeTab === 'sections' && (
                <section className="cc-pr-settings-section">
                  <p className="cc-pr-settings-section-desc">
                    Добавит на вкладку <strong>Mine</strong> отдельные блоки с активными PR из выбранных
                    репозиториев.
                  </p>
                  <SectionsPreview firstRepo={selectedSources[0]} />
                  <ChecklistPicker
                    items={filteredSourceRepos}
                    selected={selectedSources}
                    getKey={repoKey}
                    getLabel={formatRepoRef}
                    search={sourceSearch}
                    onSearchChange={setSourceSearch}
                    onToggle={(repo) =>
                      setDraft((prev) =>
                        withRepoSources(
                          prev,
                          targetRepo,
                          toggleByKey(getSourcesForRepo(targetRepo, prev), repo, repoKey),
                        ),
                      )
                    }
                    onClear={() => setDraft((prev) => withRepoSources(prev, targetRepo, []))}
                    placeholder="Поиск репозитория..."
                    groupLabel="Репозитории для дополнительных секций"
                    emptySelectedText="Выключено — выберите репозитории ниже"
                    loading={loadingRepos}
                    error={reposError}
                  />
                </section>
              )}

              {activeTab === 'test-prs' && (
                <section className="cc-pr-settings-section">
                  <p className="cc-pr-settings-section-desc">
                    Если у вашего PR и PR в выбранном репозитории общая <strong>Story</strong> (или
                    родитель Task/Bug), рядом появится ссылка на PR с тестами.
                  </p>
                  <TestPrBadgesPreview />
                  <ChecklistPicker
                    items={filteredTestLinkRepos}
                    selected={selectedTestRepos}
                    getKey={repoKey}
                    getLabel={formatRepoRef}
                    search={testLinkSearch}
                    onSearchChange={setTestLinkSearch}
                    onToggle={(repo) =>
                      setDraft((prev) =>
                        withRepoTestLinks(
                          prev,
                          targetRepo,
                          toggleByKey(getTestLinkReposForRepo(targetRepo, prev), repo, repoKey),
                        ),
                      )
                    }
                    onClear={() => setDraft((prev) => withRepoTestLinks(prev, targetRepo, []))}
                    placeholder="Поиск репозитория с тестами..."
                    groupLabel="Репозитории тестов"
                    emptySelectedText="Выключено — выберите репозитории с тестами ниже"
                    loading={loadingRepos}
                    error={reposError}
                  />
                </section>
              )}

              {activeTab === 'test-plans' && (
                <section className="cc-pr-settings-section">
                  <p className="cc-pr-settings-section-desc">
                    Покажет рядом с PR ссылки на сьюты в <strong>Test Plans</strong> из выбранных
                    проектов.
                  </p>
                  <TestPlanBadgesPreview firstProject={selectedTestPlanProjects[0]} />
                  <ChecklistPicker
                    items={filteredProjects}
                    selected={selectedTestPlanProjects}
                    getKey={projectKey}
                    getLabel={projectLabel}
                    search={testPlanProjectSearch}
                    onSearchChange={setTestPlanProjectSearch}
                    onToggle={(project) =>
                      setDraft((prev) =>
                        withRepoTestPlanProjects(
                          prev,
                          targetRepo,
                          toggleByKey(getTestPlanProjectsForRepo(targetRepo, prev), project, projectKey),
                        ),
                      )
                    }
                    onClear={() => setDraft((prev) => withRepoTestPlanProjects(prev, targetRepo, []))}
                    placeholder="Поиск проекта..."
                    groupLabel="Проекты Test Plans"
                    emptySelectedText="Выключено — выберите проекты ниже"
                    loading={loadingRepos}
                    error={reposError}
                  />
                </section>
              )}
            </div>
          </>
        )}

        <div className="cc-pr-settings-footer">
          <div className="cc-pr-settings-footer-status">
            {isDirty ? 'Есть несохранённые изменения' : ''}
          </div>
          <div className="cc-pr-settings-footer-actions">
            <button
              type="button"
              className="bolt-button enabled bolt-focus-treatment"
              onClick={onClose}
            >
              <span className="bolt-button-text body-m">Отмена</span>
            </button>
            <button
              type="button"
              className="bolt-button enabled primary bolt-focus-treatment"
              onClick={handleSave}
            >
              <span className="bolt-button-text body-m">Сохранить</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

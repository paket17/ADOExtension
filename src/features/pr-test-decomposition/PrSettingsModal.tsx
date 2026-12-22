import { useEffect, useMemo, useState } from 'react';
import { getCollectionRepositoriesCached } from './test-pr-links';
import {
  formatRepoRef,
  getSourcesForRepo,
  getTestLinkReposForRepo,
  isSameRepo,
  loadPrExtraSettings,
  parseRepoInput,
  repoKey,
  savePrExtraSettings,
  withRepoSources,
  withRepoTestLinks,
  type PrExtraSectionsSettings,
  type RepoRef,
} from './settings';

export interface PrSettingsModalProps {
  collection: string;
  currentRepo: RepoRef;
  onClose: () => void;
}

const repoListCache = new Map<string, RepoRef[]>();

function toggleRepoInList(list: readonly RepoRef[], target: RepoRef): RepoRef[] {
  const exists = list.some((item) => isSameRepo(item, target));
  return exists ? list.filter((item) => !isSameRepo(item, target)) : [...list, target];
}

function RepoMultiPicker({
  title,
  description,
  emptyNote,
  placeholder,
  groupLabel,
  repos,
  selected,
  search,
  onSearchChange,
  onChange,
  loading,
  error,
}: {
  title: string;
  description: string;
  emptyNote: string;
  placeholder: string;
  groupLabel: string;
  repos: readonly RepoRef[];
  selected: readonly RepoRef[];
  search: string;
  onSearchChange: (value: string) => void;
  onChange: (next: readonly RepoRef[]) => void;
  loading: boolean;
  error: string | null;
}) {
  const selectedKeys = useMemo(() => new Set(selected.map(repoKey)), [selected]);

  return (
    <section className="cc-pr-settings-section">
      <h3 className="cc-pr-settings-section-title">{title}</h3>
      <p className="cc-pr-settings-section-desc">{description}</p>

      {selected.length > 0 ? (
        <div className="cc-pr-settings-chips">
          {selected.map((repo) => (
            <span key={repoKey(repo)} className="cc-pr-settings-chip">
              <span>{formatRepoRef(repo)}</span>
              <button
                type="button"
                aria-label={`Удалить ${formatRepoRef(repo)}`}
                className="cc-pr-settings-chip-remove"
                onClick={() => onChange(toggleRepoInList(selected, repo))}
              >
                ×
              </button>
            </span>
          ))}
        </div>
      ) : (
        <div className="cc-pr-settings-empty-note">{emptyNote}</div>
      )}

      <div className="cc-pr-settings-picker">
        <input
          type="search"
          value={search}
          placeholder={placeholder}
          className="cc-pr-settings-input"
          onChange={(e) => onSearchChange(e.target.value)}
        />

        {!loading && !error && (
          <div className="cc-pr-settings-repo-list" role="group" aria-label={groupLabel}>
            {repos.length === 0 ? (
              <div className="cc-pr-settings-list-status">Ничего не найдено</div>
            ) : (
              repos.map((repo) => {
                const key = repoKey(repo);
                return (
                  <label key={key} className="cc-pr-settings-repo-item">
                    <input
                      type="checkbox"
                      checked={selectedKeys.has(key)}
                      onChange={() => onChange(toggleRepoInList(selected, repo))}
                    />
                    <span className="cc-pr-settings-repo-name">{formatRepoRef(repo)}</span>
                  </label>
                );
              })
            )}
          </div>
        )}
      </div>
    </section>
  );
}

export function PrSettingsModal({ collection, currentRepo, onClose }: PrSettingsModalProps) {
  const [draft, setDraft] = useState<PrExtraSectionsSettings>(() => loadPrExtraSettings());
  const [targetRepo, setTargetRepo] = useState<RepoRef>(currentRepo);

  const cacheKey = collection.toLowerCase();
  const [availableRepos, setAvailableRepos] = useState<RepoRef[]>(
    () => repoListCache.get(cacheKey) ?? [],
  );
  const [loadingRepos, setLoadingRepos] = useState(() => !repoListCache.has(cacheKey));
  const [reposError, setReposError] = useState<string | null>(null);

  const [targetSearch, setTargetSearch] = useState('');
  const [sourceSearch, setSourceSearch] = useState('');
  const [testLinkSearch, setTestLinkSearch] = useState('');

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  useEffect(() => {
    if (repoListCache.has(cacheKey)) return;

    let cancelled = false;
    setLoadingRepos(true);
    setReposError(null);

    getCollectionRepositoriesCached(collection)
      .then((repos) => {
        if (cancelled) return;
        const mapped: RepoRef[] = repos
          .filter((r) => Boolean(r.project?.name))
          .map((r) => ({ project: r.project!.name!, repository: r.name }));
        repoListCache.set(cacheKey, mapped);
        setAvailableRepos(mapped);
        setLoadingRepos(false);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setReposError(err instanceof Error ? err.message : 'Ошибка загрузки');
        setLoadingRepos(false);
      });

    return () => {
      cancelled = true;
    };
  }, [cacheKey, collection]);

  const selectedSources = useMemo(
    () => getSourcesForRepo(targetRepo, draft),
    [targetRepo, draft],
  );
  const selectedTestRepos = useMemo(
    () => getTestLinkReposForRepo(targetRepo, draft),
    [targetRepo, draft],
  );

  const targetOptionsMap = useMemo(() => {
    const map = new Map<string, RepoRef>();
    map.set(repoKey(currentRepo), currentRepo);
    map.set(repoKey(targetRepo), targetRepo);
    for (const key of Object.keys(draft.rules)) {
      const parsed = parseRepoInput(key);
      if (parsed) map.set(repoKey(parsed), parsed);
    }
    for (const key of Object.keys(draft.testLinkRules)) {
      const parsed = parseRepoInput(key);
      if (parsed) map.set(repoKey(parsed), parsed);
    }
    for (const repo of availableRepos) {
      map.set(repoKey(repo), repo);
    }
    return map;
  }, [availableRepos, currentRepo, targetRepo, draft.rules, draft.testLinkRules]);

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
    const keys = new Set([...Object.keys(draft.rules), ...Object.keys(draft.testLinkRules)]);
    return Array.from(keys)
      .map((key) => {
        const parsed = parseRepoInput(key);
        const repo = parsed ? (targetOptionsMap.get(repoKey(parsed)) ?? parsed) : null;
        const count =
          (draft.rules[key]?.length ?? 0) + (draft.testLinkRules[key]?.length ?? 0);
        return { repo, count };
      })
      .filter((item): item is { repo: RepoRef; count: number } => Boolean(item.repo));
  }, [draft.rules, draft.testLinkRules, targetOptionsMap]);

  const filterCandidateRepos = (queryRaw: string) => {
    const query = queryRaw.trim().toLowerCase();
    return availableRepos.filter((repo) => {
      if (isSameRepo(repo, targetRepo)) return false;
      if (!query) return true;
      return formatRepoRef(repo).toLowerCase().includes(query);
    });
  };

  const filteredSourceRepos = useMemo(
    () => filterCandidateRepos(sourceSearch),
    [availableRepos, sourceSearch, targetRepo],
  );
  const filteredTestLinkRepos = useMemo(
    () => filterCandidateRepos(testLinkSearch),
    [availableRepos, testLinkSearch, targetRepo],
  );

  function updateTargetSources(nextSources: readonly RepoRef[]) {
    setDraft((prev) => withRepoSources(prev, targetRepo, nextSources));
  }

  function updateTargetTestLinks(nextRepos: readonly RepoRef[]) {
    setDraft((prev) => withRepoTestLinks(prev, targetRepo, nextRepos));
  }

  function handleSave() {
    savePrExtraSettings(draft);
    onClose();
  }

  function renderRepoStatus() {
    if (loadingRepos) {
      return <div className="cc-pr-settings-list-status">Загрузка репозиториев...</div>;
    }
    if (reposError) {
      return (
        <div className="cc-pr-settings-list-status cc-pr-settings-error">
          Не удалось загрузить список репозиториев из TFS ({reposError})
        </div>
      );
    }
    return null;
  }

  return (
    <div
      className="cc-pr-settings-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Настройки дополнительных секций PR"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="cc-pr-settings-modal bolt-card depth-16">
        <div className="cc-pr-settings-header">
          <h2 className="cc-pr-settings-title">Дополнительные секции PR</h2>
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

        <div className="cc-pr-settings-body">
          {renderRepoStatus()}

          <section className="cc-pr-settings-section">
            <div className="cc-pr-settings-section-head">
              <h3 className="cc-pr-settings-section-title">
                1. Где показывать: {formatRepoRef(targetRepo)}
              </h3>
              {!isSameRepo(targetRepo, currentRepo) && (
                <button
                  type="button"
                  className="bolt-button enabled subtle cc-pr-settings-quick-btn"
                  onClick={() => setTargetRepo(currentRepo)}
                >
                  <span className="bolt-button-text body-s">
                    Текущий ({formatRepoRef(currentRepo)})
                  </span>
                </button>
              )}
            </div>

            {configuredTargets.length > 0 && (
              <div className="cc-pr-settings-chips">
                {configuredTargets.map(({ repo, count }) => {
                  const active = isSameRepo(repo, targetRepo);
                  return (
                    <button
                      key={repoKey(repo)}
                      type="button"
                      className={`cc-pr-settings-chip cc-pr-settings-chip-btn ${
                        active ? 'is-active' : ''
                      }`}
                      onClick={() => setTargetRepo(repo)}
                    >
                      {formatRepoRef(repo)} ({count})
                    </button>
                  );
                })}
              </div>
            )}

            <div className="cc-pr-settings-picker">
              <input
                type="search"
                value={targetSearch}
                placeholder="Поиск репозитория, где показывать..."
                className="cc-pr-settings-input"
                onChange={(e) => setTargetSearch(e.target.value)}
              />

              {!loadingRepos && (
                <div
                  className="cc-pr-settings-repo-list cc-pr-settings-repo-list-compact"
                  role="radiogroup"
                  aria-label="Целевой репозиторий"
                >
                  {filteredTargetOptions.length === 0 ? (
                    <div className="cc-pr-settings-list-status">Ничего не найдено</div>
                  ) : (
                    filteredTargetOptions.map((repo) => {
                      const key = repoKey(repo);
                      const selected = isSameRepo(repo, targetRepo);
                      return (
                        <label
                          key={key}
                          className={`cc-pr-settings-repo-item ${selected ? 'is-selected' : ''}`}
                        >
                          <input
                            type="radio"
                            name="cc-pr-settings-target"
                            checked={selected}
                            onChange={() => setTargetRepo(repo)}
                          />
                          <span className="cc-pr-settings-repo-name">
                            {formatRepoRef(repo)}
                            {isSameRepo(repo, currentRepo) ? ' (текущий)' : ''}
                          </span>
                        </label>
                      );
                    })
                  )}
                </div>
              )}
            </div>
          </section>

          <RepoMultiPicker
            title={`2. Что показывать в ${formatRepoRef(targetRepo)}`}
            description="Выберите один или несколько репозиториев — каждый появится отдельной секцией на вкладке Mine."
            emptyNote="Для этого репозитория дополнительные секции отключены"
            placeholder="Поиск по репозиториям коллекции..."
            groupLabel="Репозитории-источники"
            repos={filteredSourceRepos}
            selected={selectedSources}
            search={sourceSearch}
            onSearchChange={setSourceSearch}
            onChange={updateTargetSources}
            loading={loadingRepos}
            error={reposError}
          />

          <RepoMultiPicker
            title={`3. Репозитории тестов для бейджей в ${formatRepoRef(targetRepo)}`}
            description="Если у PR на вкладке Mine и у PR (active/completed) в выбранном репозитории общая Story (с учётом родителя у Task/Bug), в строке появится бейдж-ссылка."
            emptyNote="Для этого репозитория бейджи тестов отключены"
            placeholder="Поиск репозитория тестов..."
            groupLabel="Репозитории тестов"
            repos={filteredTestLinkRepos}
            selected={selectedTestRepos}
            search={testLinkSearch}
            onSearchChange={setTestLinkSearch}
            onChange={updateTargetTestLinks}
            loading={loadingRepos}
            error={reposError}
          />
        </div>

        <div className="cc-pr-settings-footer">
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
  );
}

import { useEffect, useMemo, useState } from 'react';
import { fetchCollectionRepositories } from '../../tfs/api';
import {
  formatRepoRef,
  getSourcesForRepo,
  isSameRepo,
  loadPrExtraSettings,
  parseRepoInput,
  repoKey,
  savePrExtraSettings,
  withRepoSources,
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

    fetchCollectionRepositories(collection)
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
  const selectedSourceKeys = useMemo(
    () => new Set(selectedSources.map(repoKey)),
    [selectedSources],
  );

  const targetOptionsMap = useMemo(() => {
    const map = new Map<string, RepoRef>();
    map.set(repoKey(currentRepo), currentRepo);
    map.set(repoKey(targetRepo), targetRepo);
    for (const key of Object.keys(draft.rules)) {
      const parsed = parseRepoInput(key);
      if (parsed) map.set(repoKey(parsed), parsed);
    }
    for (const repo of availableRepos) {
      map.set(repoKey(repo), repo);
    }
    return map;
  }, [availableRepos, currentRepo, targetRepo, draft.rules]);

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
    return Object.entries(draft.rules)
      .map(([key, sources]) => {
        const parsed = parseRepoInput(key);
        const repo = parsed ? (targetOptionsMap.get(repoKey(parsed)) ?? parsed) : null;
        return { repo, count: sources.length };
      })
      .filter((item): item is { repo: RepoRef; count: number } => Boolean(item.repo));
  }, [draft.rules, targetOptionsMap]);

  const filteredSourceRepos = useMemo(() => {
    const query = sourceSearch.trim().toLowerCase();
    return availableRepos.filter((repo) => {
      if (isSameRepo(repo, targetRepo)) return false;
      if (!query) return true;
      return formatRepoRef(repo).toLowerCase().includes(query);
    });
  }, [availableRepos, sourceSearch, targetRepo]);

  function updateTargetSources(nextSources: readonly RepoRef[]) {
    setDraft((prev) => withRepoSources(prev, targetRepo, nextSources));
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

              {renderRepoStatus()}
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

          <section className="cc-pr-settings-section">
            <h3 className="cc-pr-settings-section-title">
              2. Что показывать в {formatRepoRef(targetRepo)}
            </h3>
            <p className="cc-pr-settings-section-desc">
              Выберите один или несколько репозиториев — каждый появится отдельной секцией на
              вкладке Mine.
            </p>

            {selectedSources.length > 0 ? (
              <div className="cc-pr-settings-chips">
                {selectedSources.map((repo) => (
                  <span key={repoKey(repo)} className="cc-pr-settings-chip">
                    <span>{formatRepoRef(repo)}</span>
                    <button
                      type="button"
                      aria-label={`Удалить ${formatRepoRef(repo)}`}
                      className="cc-pr-settings-chip-remove"
                      onClick={() => updateTargetSources(toggleRepoInList(selectedSources, repo))}
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            ) : (
              <div className="cc-pr-settings-empty-note">
                Для этого репозитория дополнительные секции отключены
              </div>
            )}

            <div className="cc-pr-settings-picker">
              <input
                type="search"
                value={sourceSearch}
                placeholder="Поиск по репозиториям коллекции..."
                className="cc-pr-settings-input"
                onChange={(e) => setSourceSearch(e.target.value)}
              />

              {renderRepoStatus()}
              {!loadingRepos && !reposError && (
                <div
                  className="cc-pr-settings-repo-list"
                  role="group"
                  aria-label="Репозитории-источники"
                >
                  {filteredSourceRepos.length === 0 ? (
                    <div className="cc-pr-settings-list-status">Ничего не найдено</div>
                  ) : (
                    filteredSourceRepos.map((repo) => {
                      const key = repoKey(repo);
                      const checked = selectedSourceKeys.has(key);
                      return (
                        <label key={key} className="cc-pr-settings-repo-item">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              updateTargetSources(toggleRepoInList(selectedSources, repo))
                            }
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

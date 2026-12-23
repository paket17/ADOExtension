import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { PrSettingsModal } from '../pr-test-decomposition/PrSettingsModal';
import type { RepoRef } from '../pr-test-decomposition/settings';
import {
  checkForUpdate,
  dismissUpdateVersion,
  formatVersionTag,
  getExtensionVersion,
  isUpdateDismissed,
  type UpdateCheckState,
} from './update-check';

const HEADER_HINT_SEEN_KEY = 'ado-ext:header-hint-seen:v1';

function isHeaderHintSeen(): boolean {
  try {
    return window.localStorage.getItem(HEADER_HINT_SEEN_KEY) === '1';
  } catch {
    return true;
  }
}

function markHeaderHintSeen(): void {
  try {
    window.localStorage.setItem(HEADER_HINT_SEEN_KEY, '1');
  } catch {
    // Игнорируем недоступность localStorage
  }
}

export interface ExtHeaderMenuProps {
  collection: string;
  currentRepo: RepoRef | null;
}

function formatCheckedTime(timestamp: number): string {
  try {
    return new Date(timestamp).toLocaleTimeString('ru-RU', {
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

export function ExtHeaderMenu({ collection, currentRepo }: ExtHeaderMenuProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [hintVisible, setHintVisible] = useState(() => !isHeaderHintSeen());
  const [anchorPos, setAnchorPos] = useState<{ top: number; right: number; arrowRight: number }>({
    top: 48,
    right: 8,
    arrowRight: 12,
  });
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [updateState, setUpdateState] = useState<UpdateCheckState | null>(null);
  const [checking, setChecking] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  const currentVersion = getExtensionVersion();

  useEffect(() => {
    let cancelled = false;
    void checkForUpdate().then((state) => {
      if (cancelled) return;
      setUpdateState(state);
      setDismissed(isUpdateDismissed(state.latestVersion));
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!menuOpen && !hintVisible) return;

    const updatePosition = () => {
      const rect = rootRef.current?.getBoundingClientRect();
      if (!rect) return;
      const right = Math.max(8, Math.round(window.innerWidth - rect.right));
      const iconCenterFromViewportRight = window.innerWidth - (rect.left + rect.width / 2);
      const arrowRight = Math.max(10, Math.round(iconCenterFromViewportRight - right - 5));
      setAnchorPos({
        top: Math.round(rect.bottom + 8),
        right,
        arrowRight,
      });
    };

    updatePosition();
    const ro =
      typeof ResizeObserver !== 'undefined' && rootRef.current?.parentElement
        ? new ResizeObserver(updatePosition)
        : null;
    if (ro && rootRef.current?.parentElement) {
      ro.observe(rootRef.current.parentElement);
    }
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);

    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (rootRef.current?.contains(target) || popoverRef.current?.contains(target)) return;
      setMenuOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false);
    };

    if (menuOpen) {
      document.addEventListener('mousedown', onPointerDown);
      document.addEventListener('keydown', onKeyDown);
    }

    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
      if (menuOpen) {
        document.removeEventListener('mousedown', onPointerDown);
        document.removeEventListener('keydown', onKeyDown);
      }
    };
  }, [menuOpen, hintVisible]);

  const hasUpdate = updateState?.status === 'update-available' && Boolean(updateState.latestVersion);
  const showBadge = hasUpdate && !dismissed;
  const triggerTitle =
    hasUpdate && updateState?.latestVersion
      ? `ADOExtensions ${formatVersionTag(currentVersion)} — доступно обновление ${formatVersionTag(updateState.latestVersion)}`
      : `ADOExtensions ${formatVersionTag(currentVersion)}`;

  async function handleRecheck(): Promise<void> {
    setChecking(true);
    try {
      const next = await checkForUpdate({ force: true });
      setUpdateState(next);
      setDismissed(isUpdateDismissed(next.latestVersion));
    } finally {
      setChecking(false);
    }
  }

  function handleDismiss(): void {
    if (!updateState?.latestVersion) return;
    dismissUpdateVersion(updateState.latestVersion);
    setDismissed(true);
  }

  function dismissHint(): void {
    markHeaderHintSeen();
    setHintVisible(false);
  }

  function handleToggleMenu(): void {
    if (hintVisible) dismissHint();
    setMenuOpen((prev) => !prev);
  }

  function handleOpenSettings(): void {
    setMenuOpen(false);
    setSettingsOpen(true);
  }

  return (
    <div ref={rootRef} className="cc-ext-header-inner">
      <button
        type="button"
        title={triggerTitle}
        aria-label={triggerTitle}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        className={`cc-ext-header-btn bolt-button bolt-icon-button enabled subtle icon-only bolt-focus-treatment ${
          hintVisible && !menuOpen ? 'is-onboarding' : ''
        }`}
        onClick={handleToggleMenu}
      >
        <span className="fluent-icons-enabled">
          <span
            aria-hidden="true"
            className="left-icon flex-noshrink fabric-icon ms-Icon--Puzzle medium"
          />
        </span>
        {showBadge && <span className="cc-ext-header-badge" aria-hidden="true" />}
      </button>

      {hintVisible &&
        !menuOpen &&
        createPortal(
          <div
            className="cc-ext-onboarding-tip depth-16"
            role="status"
            style={
              {
                top: anchorPos.top,
                right: anchorPos.right,
                '--cc-ext-arrow-right': `${anchorPos.arrowRight}px`,
              } as CSSProperties
            }
          >
            <div className="cc-ext-onboarding-header">
              <span className="fluent-icons-enabled cc-ext-onboarding-icon-wrap">
                <span aria-hidden="true" className="fabric-icon ms-Icon--Puzzle small" />
              </span>
              <span className="cc-ext-onboarding-title">ADOExtensions</span>
            </div>
            <div className="cc-ext-onboarding-text">
              Настройки и обновления здесь.
            </div>
            <div className="cc-ext-onboarding-footer">
              <button type="button" className="cc-ext-onboarding-btn" onClick={dismissHint}>
                Ок
              </button>
            </div>
          </div>,
          document.body,
        )}

      {menuOpen &&
        createPortal(
          <div
            ref={popoverRef}
            className="cc-ext-menu-popover depth-16"
            role="menu"
            style={{ top: anchorPos.top, right: anchorPos.right }}
          >
            <div className="cc-ext-menu-header">
              <span className="cc-ext-menu-title">ADOExtensions</span>
              <span className="cc-ext-menu-version">{formatVersionTag(currentVersion)}</span>
            </div>

            <div className="cc-ext-menu-update">
              {hasUpdate && updateState?.latestVersion ? (
                <div className="cc-ext-menu-update-box">
                  <div className="cc-ext-menu-update-text">
                    Доступна версия{' '}
                    <strong>{formatVersionTag(updateState.latestVersion)}</strong>
                  </div>
                  <div className="cc-ext-menu-update-actions">
                    <a
                      className="cc-ext-menu-update-link"
                      href={updateState.releaseUrl}
                      target="_blank"
                      rel="noreferrer noopener"
                    >
                      Открыть релиз
                    </a>
                    {!dismissed && (
                      <button
                        type="button"
                        className="cc-ext-menu-text-btn"
                        onClick={handleDismiss}
                      >
                        Скрыть
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <div className="cc-ext-menu-status-row">
                  <span className="cc-ext-menu-status-text">
                    {checking || !updateState
                      ? 'Проверка обновлений…'
                      : updateState.status === 'error'
                        ? 'Не удалось проверить обновления'
                        : `Актуально (${formatCheckedTime(updateState.checkedAt)})`}
                  </span>
                  <button
                    type="button"
                    className="cc-ext-menu-text-btn"
                    disabled={checking}
                    onClick={() => void handleRecheck()}
                  >
                    {updateState?.status === 'error' ? 'Повторить' : 'Проверить'}
                  </button>
                </div>
              )}
            </div>

            <div className="cc-ext-menu-divider" />

            <button
              type="button"
              role="menuitem"
              className="cc-ext-menu-action"
              onClick={handleOpenSettings}
            >
              <span className="fluent-icons-enabled">
                <span aria-hidden="true" className="fabric-icon ms-Icon--Settings small" />
              </span>
              <span>Настройки списка PR…</span>
            </button>
          </div>,
          document.body,
        )}

      {settingsOpen &&
        createPortal(
          <PrSettingsModal
            collection={collection}
            currentRepo={currentRepo}
            onClose={() => setSettingsOpen(false)}
          />,
          document.body,
        )}
    </div>
  );
}

import { useState } from 'react';
import { createPortal } from 'react-dom';
import { PrSettingsModal } from './PrSettingsModal';
import type { RepoRef } from './settings';

export interface PrSettingsTriggerProps {
  collection: string;
  currentRepo: RepoRef;
}

export function PrSettingsTrigger({ collection, currentRepo }: PrSettingsTriggerProps) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        title="Настройки дополнительных секций PR"
        aria-label="Настройки дополнительных секций PR"
        className="cc-pr-settings-trigger bolt-button bolt-icon-button enabled subtle icon-only bolt-focus-treatment"
        onClick={() => setOpen(true)}
      >
        <span className="fluent-icons-enabled">
          <span
            aria-hidden="true"
            className="left-icon flex-noshrink fabric-icon ms-Icon--Settings small"
          />
        </span>
      </button>

      {open &&
        createPortal(
          <PrSettingsModal
            collection={collection}
            currentRepo={currentRepo}
            onClose={() => setOpen(false)}
          />,
          document.body,
        )}
    </>
  );
}

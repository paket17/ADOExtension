const RELOAD_FLAG_KEY = 'devReloadedAt';
const LAST_VERSION_KEY = 'devLastVersion';
const ALARM_NAME = 'dev-reload-keepalive';

let isPolling = false;
let configPromise = null;

async function getLastVersion() {
  const stored = await chrome.storage.session.get(LAST_VERSION_KEY);
  const value = stored[LAST_VERSION_KEY];
  return typeof value === 'number' ? value : null;
}

async function setLastVersion(version) {
  await chrome.storage.session.set({ [LAST_VERSION_KEY]: version });
}

function loadConfig() {
  if (!configPromise) {
    configPromise = fetch(chrome.runtime.getURL('dev-reload.config.json')).then((res) => res.json());
  }
  return configPromise;
}

async function reloadMatchingTabs() {
  try {
    const { matches, reloadTabs } = await loadConfig();
    if (!reloadTabs) return;

    const stored = await chrome.storage.local.get(RELOAD_FLAG_KEY);
    const reloadedAt = stored[RELOAD_FLAG_KEY];
    if (typeof reloadedAt !== 'number') return;

    await chrome.storage.local.remove(RELOAD_FLAG_KEY);
    if (Date.now() - reloadedAt > 15_000) return;

    const tabs = await chrome.tabs.query({ url: matches });
    await Promise.all(tabs.filter((t) => typeof t.id === 'number').map((t) => chrome.tabs.reload(t.id)));
  } catch {
    // Ignore tab reload errors if host permissions or tabs are unavailable
  }
}

async function pollLoop() {
  if (isPolling) return;
  isPolling = true;

  try {
    const { reloadUrl, reloadTabs } = await loadConfig();

    while (true) {
      try {
        const lastVersion = await getLastVersion();
        const query = lastVersion === null ? '' : `?v=${encodeURIComponent(String(lastVersion))}`;
        const res = await fetch(`${reloadUrl}${query}`, { cache: 'no-store' });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);

        const { version } = await res.json();
        if (lastVersion === null) {
          await setLastVersion(version);
          continue;
        }

        if (version !== lastVersion) {
          if (reloadTabs) {
            await chrome.storage.local.set({ [RELOAD_FLAG_KEY]: Date.now() });
          }
          chrome.runtime.reload();
          return;
        }
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 2000));
      }
    }
  } finally {
    isPolling = false;
  }
}

chrome.alarms.create(ALARM_NAME, { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM_NAME) void pollLoop();
});

void reloadMatchingTabs();
void pollLoop();

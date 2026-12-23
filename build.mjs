import * as esbuild from 'esbuild';
import { createServer } from 'node:http';
import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

const isWatch = process.argv.includes('--watch');
const shouldReloadTabs = !process.argv.includes('--no-tab-reload');
const DEFAULT_RELOAD_PORT = 37129;
const DIST_EXT_DIR = path.resolve('dist/extension');
const USERSCRIPT_OUT = path.resolve('dist/ADOExtensions.user.js');
const BUNDLE_OUT = path.join(DIST_EXT_DIR, 'content.js');
const DEV_RELOAD_SRC = path.resolve('scripts/dev-reload.js');
const DEV_RELOAD_OUT = path.join(DIST_EXT_DIR, 'dev-reload.js');
const DEV_RELOAD_CONFIG_OUT = path.join(DIST_EXT_DIR, 'dev-reload.config.json');

function normalizeMatchPattern(raw) {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return null;
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  return withScheme.includes('*') ? withScheme : `${withScheme}/*`;
}

function resolveMatches(defaultMatches) {
  const urlArg = process.argv.find((a) => a.startsWith('--url='))?.slice('--url='.length);
  const raw = urlArg || process.env.ADO_URL || process.env.TFS_URL;
  if (!raw) return defaultMatches;

  const parsed = raw.split(',').map(normalizeMatchPattern).filter(Boolean);
  return parsed.length > 0 ? parsed : defaultMatches;
}

function buildUserscriptHeader(manifest, matches) {
  const matchLines = matches.map((m) => `// @match        ${m}`).join('\n');
  return [
    '// ==UserScript==',
    `// @name         ${manifest.name}`,
    `// @version      ${manifest.version}`,
    `// @description  ${manifest.description}`,
    '// @namespace    https://ado-extensions.local/',
    matchLines,
    '// @run-at       document-idle',
    '// @grant        none',
    '// ==/UserScript==',
    '',
  ].join('\n');
}

function listenOnPort(server, port) {
  return new Promise((resolve, reject) => {
    const onError = (err) => {
      server.off('listening', onListening);
      reject(err);
    };
    const onListening = () => {
      server.off('error', onError);
      const addr = server.address();
      resolve(typeof addr === 'object' && addr ? addr.port : port);
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, '127.0.0.1');
  });
}

async function startDevReloadServer() {
  let buildVersion = 0;
  const waiting = new Set();

  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (url.pathname !== '/wait') {
      res.writeHead(404).end();
      return;
    }

    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', 'no-store');

    const clientVersion = url.searchParams.get('v');
    if (!clientVersion || (clientVersion !== String(buildVersion) && buildVersion > 0)) {
      res.end(JSON.stringify({ version: buildVersion }));
      return;
    }

    const entry = {
      res,
      timer: setTimeout(() => {
        waiting.delete(entry);
        res.end(JSON.stringify({ version: buildVersion }));
      }, 25_000),
    };
    waiting.add(entry);

    req.on('close', () => {
      clearTimeout(entry.timer);
      waiting.delete(entry);
    });
  });

  const preferredRaw = process.argv.find((a) => a.startsWith('--reload-port='))?.slice('--reload-port='.length);
  const preferredPort = preferredRaw ? Number(preferredRaw) : DEFAULT_RELOAD_PORT;
  const validPort =
    Number.isInteger(preferredPort) && preferredPort > 0 && preferredPort <= 65535
      ? preferredPort
      : DEFAULT_RELOAD_PORT;
  let port;
  try {
    port = await listenOnPort(server, validPort);
  } catch (err) {
    if (err && typeof err === 'object' && err.code === 'EADDRINUSE') {
      port = await listenOnPort(server, 0);
    } else {
      throw err;
    }
  }

  return {
    port,
    notify() {
      buildVersion += 1;
      const payload = JSON.stringify({ version: buildVersion });
      for (const entry of waiting) {
        clearTimeout(entry.timer);
        entry.res.end(payload);
      }
      waiting.clear();
    },
  };
}

const devReloader = isWatch ? await startDevReloadServer() : null;

async function emitArtifacts() {
  await mkdir(DIST_EXT_DIR, { recursive: true });

  const manifest = JSON.parse(await readFile('manifest.json', 'utf8'));
  const defaultMatches = (manifest.content_scripts ?? []).flatMap((cs) => cs.matches ?? []);
  const matches = resolveMatches(defaultMatches);

  if (matches.some((m) => m === 'https://*/*' || m === 'http://*/*')) {
    console.log('[build] Сборка для всех адресов (страницы TFS/ADO определяются автоматически). Для ограничения доменом передайте --url=https://... или ADO_URL');
  }

  const distManifest = {
    ...manifest,
    content_scripts: (manifest.content_scripts ?? []).map((cs) => ({ ...cs, matches })),
  };

  if (devReloader) {
    distManifest.background = { service_worker: 'dev-reload.js' };
    distManifest.permissions = [...new Set([...(manifest.permissions ?? []), 'alarms', 'storage'])];
    distManifest.host_permissions = [
      ...new Set([
        ...(manifest.host_permissions ?? []),
        `http://127.0.0.1:${devReloader.port}/*`,
        ...(shouldReloadTabs ? matches : []),
      ]),
    ];
  }

  const devConfig = devReloader
    ? JSON.stringify({ reloadUrl: `http://127.0.0.1:${devReloader.port}/wait`, matches, reloadTabs: shouldReloadTabs }, null, 2)
    : null;

  const writes = [
    readFile(BUNDLE_OUT, 'utf8'),
    writeFile(path.join(DIST_EXT_DIR, 'manifest.json'), JSON.stringify(distManifest, null, 2), 'utf8'),
    devReloader ? copyFile(DEV_RELOAD_SRC, DEV_RELOAD_OUT) : rm(DEV_RELOAD_OUT, { force: true }),
    devConfig ? writeFile(DEV_RELOAD_CONFIG_OUT, devConfig, 'utf8') : rm(DEV_RELOAD_CONFIG_OUT, { force: true }),
  ];

  const [bundleCode] = await Promise.all(writes);

  const header = buildUserscriptHeader(manifest, matches);
  await writeFile(USERSCRIPT_OUT, `${header}${bundleCode}`, 'utf8');
}

const postBuildPlugin = {
  name: 'emit-extension-and-userscript',
  setup(build) {
    build.onEnd(async (result) => {
      if (result.errors.length > 0) return;
      await emitArtifacts();
      devReloader?.notify();
      console.log('[build] Built dist/extension/ and dist/ADOExtensions.user.js');
    });
  },
};

const manifestForDefine = JSON.parse(await readFile('manifest.json', 'utf8'));

const ctx = await esbuild.context({
  entryPoints: ['src/main.ts'],
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: ['chrome110', 'firefox115'],
  outfile: BUNDLE_OUT,
  minify: false,
  sourcemap: false,
  define: {
    __ADO_EXT_VERSION__: JSON.stringify(manifestForDefine.version ?? '0.0'),
    __ADO_EXT_REPO__: JSON.stringify('paket17/ADOExtension'),
  },
  loader: {
    '.css': 'text',
  },
  plugins: [postBuildPlugin],
});

if (isWatch) {
  await ctx.watch();
  console.log(`[build] Watching for changes (Chrome auto-reload on http://127.0.0.1:${devReloader.port})...`);
} else {
  await ctx.rebuild();
  await ctx.dispose();
}

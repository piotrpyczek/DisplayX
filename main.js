const { app, BrowserWindow, dialog, globalShortcut, ipcMain, Menu, nativeImage, screen, Tray } = require('electron');
const { execFile } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { existsSync, mkdirSync } = require('node:fs');
const fs = require('node:fs/promises');
const path = require('node:path');
const { promisify } = require('node:util');
const { productName } = require('./package.json');

const demo = process.argv.includes('--demo');
const profileBackupFormat = 'monitor-profile';
const hiddenLaunchArgument = '--start-hidden';
const portableExecutable = path.join(__dirname, 'dist', productName, productName + '.exe');
const usePortableExecutable = !app.isPackaged && existsSync(portableExecutable);
const loginItem = {
  name: productName,
  path: usePortableExecutable ? portableExecutable : process.execPath,
  args: app.isPackaged || usePortableExecutable ? [hiddenLaunchArgument] : [__dirname, hiddenLaunchArgument],
};
const profileShortcuts = ['Control+Shift+F9', 'Control+Shift+F8', 'Control+Shift+F10', 'Control+Alt+F9', 'Control+Alt+Shift+F9'];
const runFile = promisify(execFile);
const demoMonitors = [
  { id: 'demo-1', name: 'Dell U2723QE', current: 15, inputs: [15, 17, 27] },
  { id: 'demo-2', name: 'LG 27UP850', current: 17, inputs: [15, 17, 18, 27] },
];

async function hardware(entries, capabilities = false, monitorIds) {
  if (demo) {
    if (!entries) return demoMonitors.filter(({ id }) => !monitorIds || monitorIds.includes(id))
      .map((monitor) => capabilities ? { ...monitor, reportedInputs: monitor.inputs } : monitor);
    return entries.map(({ monitorId, input }) => {
      const monitor = demoMonitors.find(({ id }) => id === monitorId);
      if (!monitor) return { id: monitorId, status: 'missing' };
      monitor.current = input;
      return { id: monitorId, status: 'sent' };
    });
  }
  const shell = path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const args = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
    '-File', path.join(__dirname, 'hardware', 'ddc.ps1')];
  if (entries) {
    args.push('-Payload', Buffer.from(JSON.stringify(entries)).toString('base64'));
  }
  if (capabilities) args.push('-Capabilities');
  if (monitorIds) args.push('-MonitorIds', Buffer.from(JSON.stringify(monitorIds)).toString('base64'));
  const { stdout } = await runFile(shell, args, { windowsHide: true, timeout: 90000 });
  return JSON.parse(stdout);
}

const userData = path.join(app.getPath('appData'), demo ? productName + ' Demo' : productName);
mkdirSync(userData, { recursive: true });
app.setPath('userData', userData);
const store = path.join(app.getPath('userData'), 'profiles.json');
const shortcutFile = path.join(userData, 'shortcut.txt');
const inputCacheFile = path.join(userData, 'monitor-inputs.json');
let inputCache;
let queue = Promise.resolve();
let scannedMonitors = [];
let identifiers = [];
let updateTrayMenu = () => {};
let lastSelectedProfileId;

function enqueue(operation) {
  const pending = queue.then(operation);
  queue = pending.catch(() => {});
  return pending;
}

function register(channel, handler) {
  ipcMain.handle(channel, (_event, ...args) => enqueue(() => handler(...args)));
}

async function readProfiles() {
  try {
    return JSON.parse(await fs.readFile(store, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

async function writeProfiles(profiles) {
  await fs.mkdir(path.dirname(store), { recursive: true });
  const temporary = store + '.tmp';
  await fs.writeFile(temporary, JSON.stringify(profiles, null, 2));
  await fs.rename(temporary, store);
  updateTrayMenu(profiles);
  return profiles;
}

function profileFields(profile) {
  const { name, entries } = profile ?? {};
  const profileName = typeof name === 'string' ? name.trim() : '';
  if (!profileName || profileName.length > 80 || !Array.isArray(entries) || !entries.length
      || entries.length > 32 || entries.some((entry) =>
        !entry || typeof entry.monitorId !== 'string' || !entry.monitorId || entry.monitorId.length > 512
        || typeof entry.name !== 'string' || entry.name.length > 256
        || !Number.isInteger(entry.input) || entry.input < 1 || entry.input > 255)
      || new Set(entries.map(({ monitorId }) => monitorId)).size !== entries.length) {
    throw new Error('Profil musi mieć nazwę i co najmniej jedno prawidłowe wejście.');
  }
  return {
    name: profileName,
    entries: entries.map(({ monitorId, name, input }) => ({ monitorId, name, input })),
  };
}

function profileKey(profile) {
  return JSON.stringify([
    profile.name,
    profile.entries.map(({ monitorId, input }) => [monitorId, input]).sort(),
  ]);
}

function inputCodes(values) {
  if (!Array.isArray(values)) return [];
  return [...new Set(values.filter((input) => Number.isInteger(input) && input >= 1 && input <= 255))]
    .sort((left, right) => left - right);
}

async function readInputCache() {
  if (inputCache) return inputCache;
  inputCache = new Map();
  try {
    const stored = JSON.parse(await fs.readFile(inputCacheFile, 'utf8'));
    if (stored?.version === 1 && Array.isArray(stored.monitors)) {
      for (const monitor of stored.monitors) {
        const ports = inputCodes(monitor?.inputs);
        if (typeof monitor?.id === 'string' && ports.length) inputCache.set(monitor.id, ports);
      }
    }
  } catch (error) {
    if (error.code !== 'ENOENT') console.warn('Nie udało się odczytać zapisanej listy wejść:', error.message);
  }
  return inputCache;
}

async function saveInputCache(cache) {
  const temporary = inputCacheFile + '.tmp';
  const monitors = Array.from(cache, ([id, inputs]) => ({ id, inputs }));
  await fs.writeFile(temporary, JSON.stringify({ version: 1, monitors }, null, 2));
  await fs.rename(temporary, inputCacheFile);
}

register('scan', async () => {
  const [found, cache] = await Promise.all([hardware(), readInputCache()]);
  scannedMonitors = found.map((monitor, index) => ({
    ...monitor, number: index + 1, cachedInputs: cache.get(monitor.id),
  }));
  return scannedMonitors;
});

register('capabilities', async (force) => {
  const cache = await readInputCache();
  const ids = scannedMonitors.map(({ id }) => id).filter((id) => force === true || !cache.has(id));
  const detected = ids.length ? await hardware(null, true, ids) : [];
  const refreshed = new Map(detected.map(({ id, inputs }) => [id, inputCodes(inputs)]));
  let changed = false;
  for (const { id, reportedInputs } of detected) {
    const ports = inputCodes(reportedInputs);
    if (!ports.length || JSON.stringify(cache.get(id)) === JSON.stringify(ports)) continue;
    cache.set(id, ports);
    changed = true;
  }
  if (changed) {
    try { await saveInputCache(cache); }
    catch (error) { console.warn('Nie udało się zapisać listy wejść:', error.message); }
  }
  return scannedMonitors.map(({ id }) => ({ id, inputs: cache.get(id) ?? refreshed.get(id) ?? [] }));
});
register('monitor:input', async (monitorId, input) => {
  if (typeof monitorId !== 'string' || !monitorId || monitorId.length > 512
      || !Number.isInteger(input) || input < 1 || input > 255) {
    throw new Error('Wybierz prawidłowe wejście monitora.');
  }
  const [result] = await hardware([{ monitorId, input }]);
  return result;
});

ipcMain.handle('identify', () => {
  for (const identifier of identifiers) {
    if (!identifier.isDestroyed()) identifier.destroy();
  }
  identifiers = [];
  if (demo) return 0;

  const targets = new Map();
  for (const monitor of scannedMonitors) {
    const point = screen.screenToDipPoint(monitor.center);
    const display = screen.getDisplayNearestPoint(point);
    const { x, y, width, height } = display.bounds;
    if (point.x < x || point.x >= x + width || point.y < y || point.y >= y + height) continue;
    const candidates = targets.get(display.id) ?? [];
    candidates.push({ monitor, x, y, width, height });
    targets.set(display.id, candidates);
  }

  for (const candidates of targets.values()) {
    if (candidates.length !== 1) continue;
    const [{ monitor, x, y, width, height }] = candidates;
    const identifier = new BrowserWindow({
      x: x + Math.floor((width - 210) / 2),
      y: y + Math.floor((height - 145) / 2),
      width: 210, height: 145,
      show: false, frame: false, focusable: false, resizable: false,
      movable: false, skipTaskbar: true, alwaysOnTop: true,
      backgroundColor: '#171717',
      webPreferences: { sandbox: true },
    });
    identifiers.push(identifier);
    identifier.setIgnoreMouseEvents(true);
    identifier.once('ready-to-show', () => {
      identifier.showInactive();
      const timer = setTimeout(() => {
        if (!identifier.isDestroyed()) identifier.destroy();
      }, 3500);
      identifier.once('closed', () => clearTimeout(timer));
    });
    identifier.loadFile(path.join(__dirname, 'ui', 'identify.html'), {
      query: { number: String(monitor.number) },
    }).catch(() => {
      if (!identifier.isDestroyed()) identifier.destroy();
    });
  }
  return identifiers.length;
});
register('profiles:list', readProfiles);
ipcMain.handle('profiles:export', async (event) => {
  const profiles = await enqueue(readProfiles);
  const window = BrowserWindow.fromWebContents(event.sender);
  const { canceled, filePath } = await dialog.showSaveDialog(window, {
    title: 'Eksport profili',
    defaultPath: path.join(app.getPath('documents'), 'displayx-export.json'),
    filters: [{ name: 'Pliki JSON', extensions: ['json'] }],
  });
  if (canceled) return false;
  if (path.resolve(filePath).toLowerCase() === path.resolve(store).toLowerCase()) {
    throw new Error('Wybierz nazwę pliku inną niż plik używany przez aplikację.');
  }
  const backup = { format: profileBackupFormat, version: 1, profiles };
  await fs.writeFile(filePath, JSON.stringify(backup, null, 2) + '\n', 'utf8');
  return true;
});
ipcMain.handle('profiles:import', async (event) => {
  const window = BrowserWindow.fromWebContents(event.sender);
  const { canceled, filePaths } = await dialog.showOpenDialog(window, {
    title: 'Import profili',
    properties: ['openFile'],
    filters: [{ name: 'Pliki JSON', extensions: ['json'] }],
  });
  if (canceled) return null;
  const contents = await fs.readFile(filePaths[0], 'utf8');
  let backup;
  try {
    backup = JSON.parse(contents.replace(/^\uFEFF/, ''));
  } catch {
    throw new Error('Wybrany plik nie zawiera poprawnego JSON.');
  }
  if (backup?.format !== profileBackupFormat || backup.version !== 1 || !Array.isArray(backup.profiles)) {
    throw new Error('Wybierz plik JSON wyeksportowany z ' + productName + '.');
  }
  const imported = backup.profiles.map((profile) => profileFields(profile));
  return enqueue(async () => {
    const profiles = await readProfiles();
    const keys = new Set(profiles.map(profileKey));
    let added = 0;
    for (const profile of imported) {
      const key = profileKey(profile);
      if (keys.has(key)) continue;
      profiles.push({ id: randomUUID(), ...profile });
      keys.add(key);
      added++;
    }
    if (added) await writeProfiles(profiles);
    return { profiles, added, skipped: imported.length - added };
  });
});
register('profiles:save', async (edited) => {
  const fields = profileFields(edited);
  const profiles = await readProfiles();
  const index = profiles.findIndex((profile) => profile.id === edited.id);
  const profile = { id: index < 0 ? randomUUID() : edited.id, ...fields };
  if (index < 0) profiles.push(profile);
  else profiles[index] = profile;
  return writeProfiles(profiles);
});
register('profiles:remove', async (id) => writeProfiles((await readProfiles()).filter((profile) => profile.id !== id)));
async function applyProfile(id, next = false) {
  const profiles = await readProfiles();
  if (next && profiles.length === 0) throw new Error('Zapisz co najmniej jeden profil.');
  const previous = profiles.findIndex((profile) => profile.id === lastSelectedProfileId);
  const profile = next ? profiles[(previous + 1) % profiles.length] : profiles.find((item) => item.id === id);
  if (!profile) throw new Error('Profil został usunięty.');
  lastSelectedProfileId = profile.id;
  return { profile, results: await hardware(profile.entries) };
}
register('profiles:apply', async (id) => (await applyProfile(id)).results);

function trayIcon() {
  const width = 16;
  const pixels = Buffer.alloc(width * width * 4);
  const strokes = [
    { x: 1, y: 2, width: 14, height: 2 },
    { x: 1, y: 4, width: 2, height: 6 },
    { x: 13, y: 4, width: 2, height: 6 },
    { x: 1, y: 10, width: 14, height: 2 },
    { x: 7, y: 12, width: 2, height: 2 },
    { x: 5, y: 14, width: 6, height: 2 },
  ];
  for (const stroke of strokes) {
    for (let y = stroke.y; y < stroke.y + stroke.height; y++) {
      for (let x = stroke.x; x < stroke.x + stroke.width; x++) {
        pixels.writeUInt32LE(0xff88e0cc, (y * width + x) * 4);
      }
    }
  }
  return nativeImage.createFromBitmap(pixels, { width, height: width });
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  let window;
  let quitting = false;
  let tray;
  let popup;
  let shortcutRunning = false;
  let registeredShortcut;
  function notifyTray(content, iconType = 'info') {
    if (!tray || tray.isDestroyed()) return;
    if (popup && !popup.isDestroyed()) popup.destroy();
    const { x, y, width, height } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
    const popupWidth = 370;
    const popupHeight = 100;
    const notification = new BrowserWindow({
      x: x + width - popupWidth - 16, y: y + height - popupHeight - 16,
      width: popupWidth, height: popupHeight,
      show: false, frame: false, focusable: false, resizable: false,
      skipTaskbar: true, alwaysOnTop: true, backgroundColor: '#171717',
      webPreferences: { sandbox: true },
    });
    popup = notification;
    notification.setIgnoreMouseEvents(true);
    notification.once('ready-to-show', () => {
      notification.showInactive();
      const timer = setTimeout(() => notification.destroy(), 4000);
      notification.once('closed', () => clearTimeout(timer));
    });
    notification.loadFile(path.join(__dirname, 'ui', 'notification.html'), {
      query: { content, kind: iconType },
    }).catch(() => {
      if (!notification.isDestroyed()) notification.destroy();
    });
  }

  function showWindow() {
    if (!window || window.isDestroyed()) return;
    if (window.isMinimized()) window.restore();
    window.show();
    // Windows can honor the launcher's hidden state on the first show request.
    if (!window.isVisible()) window.show();
    window.focus();
  }
  async function applyFromTray(id) {
    try {
      const { profile, results } = await enqueue(() => applyProfile(id, id === undefined));
      const unavailable = results.filter(({ status }) => status === 'missing' || status === 'failed').length;
      const status = unavailable
        ? 'Nie udało się przełączyć ' + unavailable + ' z ' + results.length + ' monitorów.'
        : 'Zastosowano profil.';
      notifyTray(profile.name + ' — ' + status, unavailable ? 'warning' : 'info');
      if (!window.isDestroyed()) window.webContents.send('profiles:tray-applied', profile.entries, results);
    } catch (error) {
      notifyTray('Nie udało się zastosować profilu. ' + error.message, 'error');
    }
  }
  async function advanceProfile() {
    if (shortcutRunning) return;
    shortcutRunning = true;
    try {
      await applyFromTray();
    } finally {
      shortcutRunning = false;
    }
  }
  function readSettings() {
    return { autostart: autostartEnabled(), shortcut: registeredShortcut ?? '', shortcuts: profileShortcuts };
  }

  async function changeShortcut(shortcut) {
    if (!profileShortcuts.includes(shortcut)) throw new Error('Wybierz prawidłowy skrót.');
    const profiles = await readProfiles();
    const previous = registeredShortcut;
    try {
      if (shortcut !== previous && !globalShortcut.register(shortcut, advanceProfile)) {
        throw new Error('Skrót ' + shortcut.replace('Control', 'Ctrl') + ' jest niedostępny w Windows.');
      }
      try {
        await fs.writeFile(shortcutFile, shortcut);
      } catch (error) {
        if (shortcut !== previous) globalShortcut.unregister(shortcut);
        throw error;
      }
      if (previous && previous !== shortcut) globalShortcut.unregister(previous);
      registeredShortcut = shortcut;
    } finally {
      updateTrayMenu(profiles);
    }
    return readSettings();
  }

  function autostartEnabled() {
    const { launchItems } = app.getLoginItemSettings(loginItem);
    return launchItems.some((item) => item.scope === 'user' && item.name === loginItem.name && item.enabled);
  }

  async function changeAutostart(openAtLogin) {
    if (typeof openAtLogin !== 'boolean') throw new Error('Nieprawidłowe ustawienie autostartu.');
    const profiles = await readProfiles();
    try {
      app.setLoginItemSettings({ ...loginItem, openAtLogin });
      if (autostartEnabled() !== openAtLogin) throw new Error('Windows nie zapisał ustawienia autostartu.');
    } finally {
      updateTrayMenu(profiles);
    }
    return readSettings();
  }

  register('settings:read', readSettings);
  register('settings:shortcut', changeShortcut);
  register('settings:autostart', changeAutostart);

  app.on('second-instance', (_event, argv) => {
    if (!argv.includes(hiddenLaunchArgument)) showWindow();
  });
  app.whenReady().then(() => {
    window = new BrowserWindow({
      width: 1200, height: 760, minWidth: 620, minHeight: 520,
      icon: path.join(__dirname, 'assets', 'monitor.ico'),
      show: !process.argv.includes(hiddenLaunchArgument),
      frame: false, thickFrame: false,
      titleBarStyle: 'hidden',
      titleBarOverlay: { color: '#171717', symbolColor: '#c4c4c4', height: 44 },
      backgroundColor: '#1c1c1c', autoHideMenuBar: true,
      webPreferences: { preload: path.join(__dirname, 'preload.js'), sandbox: true },
    });
    const notifyDisplaysChanged = () => {
      if (!window.isDestroyed()) window.webContents.send('displays:changed');
    };
    if (!demo) {
      screen.on('display-added', notifyDisplaysChanged);
      screen.on('display-removed', notifyDisplaysChanged);
      window.once('closed', () => {
        screen.removeListener('display-added', notifyDisplaysChanged);
        screen.removeListener('display-removed', notifyDisplaysChanged);
      });
    }
    tray = new Tray(trayIcon());
    tray.setToolTip(productName);
    updateTrayMenu = (profiles) => {
      if (tray.isDestroyed()) return;
      const settings = readSettings();
      const shortcutLabel = settings.shortcut.replace('Control', 'Ctrl') || 'skrót niedostępny';
      tray.setContextMenu(Menu.buildFromTemplate([
        { label: 'Pokaż ' + productName, click: showWindow },
        {
          label: 'Przełącz profil',
          submenu: profiles.length ? profiles.map((profile) => ({
            label: profile.name.replaceAll('&', '&&'),
            click: () => applyFromTray(profile.id),
          })) : [{ label: 'Brak zapisanych profili', enabled: false }],
        },
        {
          label: 'Następny profil (' + shortcutLabel + ')',
          enabled: profiles.length > 0,
          click: () => applyFromTray(),
        },
        {
          label: 'Skrót globalny',
          submenu: profileShortcuts.map((shortcut) => ({
            label: shortcut.replace('Control', 'Ctrl'),
            type: 'radio',
            checked: shortcut === registeredShortcut,
            click: () => enqueue(() => changeShortcut(shortcut))
              .catch((error) => notifyTray(error.message, 'error')),
          })),
        },
        { type: 'separator' },
        {
          label: 'Uruchamiaj po zalogowaniu do Windows',
          type: 'checkbox',
          checked: settings.autostart,
          click: (item) => enqueue(() => changeAutostart(item.checked))
            .catch((error) => notifyTray(error.message, 'error')),
        },
        { label: 'Zakończ', click: () => app.quit() },
      ]));
      if (!window.isDestroyed()) window.webContents.send('settings:changed', settings);
    };
    updateTrayMenu([]);
    enqueue(async () => {
      const preferred = (await fs.readFile(shortcutFile, 'utf8').catch(() => '')).trim();
      const candidates = profileShortcuts.includes(preferred)
        ? [preferred, ...profileShortcuts.filter((shortcut) => shortcut !== preferred)] : profileShortcuts;
      if (tray.isDestroyed()) return;
      registeredShortcut = candidates.find((shortcut) => globalShortcut.register(shortcut, advanceProfile));
      updateTrayMenu(await readProfiles());
    }).catch(console.error);
    tray.on('click', showWindow);
    tray.on('double-click', showWindow);
    window.on('close', (event) => {
      if (quitting) return;
      event.preventDefault();
      window.hide();
    });
    window.on('session-end', () => { quitting = true; });
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', (event) => event.preventDefault());
    window.on('closed', () => {
      if (popup && !popup.isDestroyed()) popup.destroy();
      for (const identifier of identifiers) {
        if (!identifier.isDestroyed()) identifier.destroy();
      }
    });
    window.loadFile(path.join(__dirname, 'ui', 'index.html'), { query: demo ? { demo: '1' } : {} });
  });
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', () => {
    quitting = true;
    tray?.destroy();
  });
  app.on('will-quit', () => globalShortcut.unregisterAll());
}

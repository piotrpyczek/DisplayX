const $ = (id) => document.getElementById(id);
const api = window.monitor;
const demo = new URLSearchParams(location.search).has('demo');
const labels = new Map([
  [1, 'VGA 1'], [2, 'VGA 2'], [3, 'DVI 1'], [4, 'DVI 2'],
  [15, 'DisplayPort 1'], [16, 'DisplayPort 2'], [17, 'HDMI 1'],
  [18, 'HDMI 2'], [27, 'USB-C (zależnie od modelu)'],
]);
const hex = (code) => '0x' + code.toString(16).padStart(2, '0').toUpperCase();
const inputName = (code) => labels.has(code) ? labels.get(code) + ' · ' + hex(code) : 'Wejście ' + hex(code);
let monitors = [];
let profiles = [];
let busy = false;
const activity = new Set();
let scanned = false;
let editing;
let switchingMonitor;
let fields = [];
const knownInputs = new Map();
const requestedInputs = new Map();
const switchFollowUpScans = 3;
let monitorRefreshTimer;
let pendingMonitorScans = 0;
let capabilitiesRequest;
let settings;
let settingsBusy = false;

function setActivity(operation, running) {
  if (running) activity.add(operation);
  else activity.delete(operation);
  $('activity-indicator').hidden = !activity.size;
}

function setBusy(running) {
  busy = running;
  setActivity('action', running);
  if (!running) resumeMonitorRefresh();
}

function monitorName(monitor) {
  return monitor.number ? 'Monitor ' + monitor.number + ' · ' + monitor.name : monitor.name;
}

function showView(view) {
  for (const name of ['profiles', 'monitors', 'settings']) {
    const selected = name === view;
    $(name + '-view').hidden = !selected;
    const navigation = $(name + '-nav');
    if (selected) navigation.setAttribute('aria-current', 'page');
    else navigation.removeAttribute('aria-current');
  }
  if (view === 'monitors') {
    renderMonitors();
    loadQuickInputs();
  }
  if (view === 'settings') runSettings(() => api.readSettings());
}

function renderSettings() {
  const autostart = $('autostart-setting');
  const shortcut = $('shortcut-setting');
  autostart.disabled = shortcut.disabled = settingsBusy || !settings;
  if (!settings) return;
  autostart.checked = settings.autostart;
  if (!shortcut.options.length) {
    const unavailable = new Option('Niedostępny', '');
    unavailable.hidden = true;
    unavailable.disabled = true;
    shortcut.add(unavailable);
    for (const value of settings.shortcuts) shortcut.add(new Option(value.replace('Control', 'Ctrl'), value));
  }
  shortcut.value = settings.shortcut;
}

async function runSettings(operation, message = '') {
  if (settingsBusy) return;
  settingsBusy = true;
  setActivity('settings', true);
  $('settings-status').textContent = '';
  renderSettings();
  try {
    settings = await operation();
    $('settings-status').textContent = message;
  } catch (error) {
    $('settings-status').textContent = errorText(error);
  } finally {
    settingsBusy = false;
    setActivity('settings', false);
    renderSettings();
  }
}

function node(tag, value, className) {
  const element = document.createElement(tag);
  if (value) element.textContent = value;
  if (className) element.className = className;
  return element;
}

function button(text, action, className) {
  const element = node('button', text, className);
  element.type = 'button';
  element.disabled = busy;
  element.addEventListener('click', action);
  return element;
}

function render() {
  $('refresh').disabled = busy;
  $('refresh-inputs').disabled = busy || !monitors.length;
  $('identify').disabled = demo || !monitors.length;
  $('new').disabled = busy || !monitors.length;
  $('export').disabled = busy || !profiles.length;
  $('import').disabled = busy;
  $('profiles').replaceChildren(...profiles.map((profile) => {
    const card = node('article', '', 'card');
    const header = node('div', '', 'profile-heading');
    const list = node('ul');
    for (const entry of profile.entries) {
      const monitor = monitors.find(({ id }) => id === entry.monitorId);
      list.append(node('li', (monitor ? monitorName(monitor) : entry.name) + ' · ' + inputName(entry.input)));
    }
    const actions = node('div', '', 'actions profile-actions');
    actions.append(
      button('Edytuj', () => openEditor(profile)),
      button('Usuń', () => {
        if (window.confirm('Usunąć profil „' + profile.name + '”?')) {
          perform(async () => { profiles = await api.remove(profile.id); }, 'Profil usunięty.');
        }
      }),
      button('Zastosuj', () => apply(profile), 'primary'),
    );
    header.append(node('h3', profile.name), actions);
    card.append(header, list);
    return card;
  }));
  if (!profiles.length) $('profiles').append(node('p', 'Brak zapisanych profili.', 'card empty'));
  renderMonitors();
}

function renderMonitors() {
  $('monitors').replaceChildren(...monitors.map((monitor) => {
    const card = node('article', '', 'card');
    const header = node('div', '', 'monitor-heading');
    const change = button('Zmień wejście', () => openMonitorInput(monitor));
    change.setAttribute('aria-label', 'Zmień wejście: ' + monitorName(monitor));
    header.append(node('h3', monitorName(monitor)), change);
    const requested = requestedInputs.get(monitor.id);
    card.append(header);
    const displayedInput = monitor.current ?? requested;
    const inputLabel = node('p', displayedInput == null
      ? 'Bieżące wejście niedostępne przez DDC/CI' : inputName(displayedInput));
    if (monitor.current == null && requested != null) inputLabel.title = 'Ostatnio wybrane wejście';
    card.append(inputLabel);
    const inputs = new Set([...(knownInputs.get(monitor.id) ?? []), ...monitor.inputs]);
    if (requested != null) inputs.add(requested);
    if (requested != null || [...inputs].some((input) => input !== monitor.current)) {
      const shortcuts = node('div', '', 'quick-inputs');
      shortcuts.setAttribute('role', 'group');
      shortcuts.setAttribute('aria-label', 'Szybkie wejścia: ' + monitorName(monitor));
      for (const input of inputs) {
        const label = input === 27 ? 'USB-C' : (labels.get(input) ?? hex(input));
        if (input === monitor.current) {
          const current = node('span', label, 'quick-input-current');
          current.setAttribute('aria-label', inputName(input) + ' — bieżące wejście');
          current.title = 'Bieżące wejście';
          shortcuts.append(current);
          continue;
        }
        const shortcut = button(label, () => switchMonitor(monitor, input));
        shortcut.setAttribute('aria-label', 'Przełącz ' + monitorName(monitor) + ' na ' + inputName(input));
        shortcut.title = inputName(input);
        if (input === requested) {
          shortcut.classList.add('quick-input-requested');
          shortcut.setAttribute('aria-label', inputName(input) + ' — wybrane, brak potwierdzenia DDC/CI');
        }
        shortcuts.append(shortcut);
      }
      card.append(shortcuts);
    }
    return card;
  }));
  if (!monitors.length && (scanned || !busy)) {
    const message = scanned ? 'Brak dostępnych monitorów. Sprawdź połączenie z ekranem i odśwież listę.'
      : 'Odśwież listę, aby wykryć monitory.';
    $('monitors').append(node('p', message, 'card empty'));
  }
}

function errorText(error) {
  return error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
}

async function perform(operation, success = '') {
  if (busy) return;
  setBusy(true);
  $('status').textContent = '';
  render();
  try {
    $('status').textContent = await operation() ?? success;
  } catch (error) {
    $('status').textContent = errorText(error);
  } finally {
    setBusy(false);
    render();
  }
}

async function refresh() {
  monitors = await api.scan();
  for (const monitor of monitors) {
    if (Array.isArray(monitor.cachedInputs)) knownInputs.set(monitor.id, monitor.cachedInputs);
    if (monitor.current === requestedInputs.get(monitor.id)) requestedInputs.delete(monitor.id);
  }
  scanned = true;
  loadQuickInputs();
}

function rememberRequestedInputs(entries, results) {
  const accepted = new Set(results.filter(({ status }) => status === 'sent' || status === 'unchanged').map(({ id }) => id));
  for (const { monitorId, input } of entries) {
    if (accepted.has(monitorId)) requestedInputs.set(monitorId, input);
  }
  renderMonitors();
}

function resumeMonitorRefresh() {
  if (pendingMonitorScans && monitorRefreshTimer === undefined && !busy && !activity.has('recheck')) {
    scheduleMonitorRefresh();
  }
}

function scheduleMonitorRefresh(scans = 1) {
  pendingMonitorScans = Math.max(pendingMonitorScans, scans);
  clearTimeout(monitorRefreshTimer);
  monitorRefreshTimer = setTimeout(async () => {
    monitorRefreshTimer = undefined;
    if (busy || activity.has('recheck')) return;
    pendingMonitorScans--;
    setActivity('recheck', true);
    try {
      await refresh();
      render();
    } catch {
      // Windows may still be updating the available displays.
    } finally {
      setActivity('recheck', false);
      resumeMonitorRefresh();
    }
  }, 1500);
}

async function refreshAfterSwitch(summary) {
  $('status').textContent = summary;
  try { await refresh(); } catch { summary += '\nNie udało się odświeżyć listy monitorów.'; }
  scheduleMonitorRefresh(switchFollowUpScans);
  return summary;
}

function switchStatus(result) {
  const messages = {
    sent: 'polecenie wysłane',
    unchanged: 'wejście już ustawione',
    missing: 'monitor niedostępny z tego komputera',
    failed: 'polecenie odrzucone',
  };
  return messages[result.status] + (result.status === 'failed' ? ' (' + result.error + ')' : '');
}

function apply(profile) {
  perform(async () => {
    const results = await api.apply(profile.id);
    const summary = results.map((result) => {
      const { name } = profile.entries.find((entry) => entry.monitorId === result.id);
      return name + ' — ' + switchStatus(result);
    });
    rememberRequestedInputs(profile.entries, results);
    return refreshAfterSwitch(summary.join('\n'));
  });
}

function addInputs(select, inputs) {
  const existing = new Set(Array.from(select.options, ({ value }) => value));
  for (const input of inputs) {
    if (!existing.has(String(input))) select.add(new Option(inputName(input), input), select.options.length - 1);
  }
}

function readInput(select, custom) {
  const value = select.value === 'custom' ? custom.value.trim() : select.value;
  const input = /^(?:0x[\da-f]{1,2}|\d{1,3})$/i.test(value) ? Number(value) : NaN;
  if (!Number.isInteger(input) || input < 1 || input > 255) {
    throw new Error('Wpisz kod od 1 do 255, np. 17 lub 0x11.');
  }
  return input;
}

function readCapabilities(force = false) {
  const load = () => api.capabilities(force).then((detected) => {
    for (const { id, inputs } of detected) knownInputs.set(id, inputs);
  });
  if (force) return load();
  if (!capabilitiesRequest) {
    setActivity('inputs', true);
    capabilitiesRequest = load().finally(() => {
      capabilitiesRequest = undefined;
      setActivity('inputs', false);
    });
  }
  return capabilitiesRequest;
}

async function loadQuickInputs() {
  if (!monitors.some(({ id }) => !knownInputs.has(id))) return;
  const status = $('quick-inputs-status');
  status.textContent = '';
  try {
    await readCapabilities();
    status.textContent = '';
    if (!$('monitors-view').hidden) renderMonitors();
  } catch {
    status.textContent = 'Nie udało się odczytać listy wejść. Użyj przycisku „Zmień wejście”.';
  }
}

async function openMonitorInput(monitor) {
  switchingMonitor = monitor;
  const dialog = $('input-dialog');
  const select = $('monitor-input');
  const custom = $('input-code');
  const progress = $('input-progress');
  const loading = $('input-loading');
  loading.hidden = true;
  $('input-monitor').textContent = monitorName(monitor);
  $('input-error').textContent = '';
  progress.textContent = '';
  custom.value = '';
  custom.hidden = true;
  const placeholder = new Option('Wybierz wejście…', '');
  placeholder.disabled = true;
  placeholder.hidden = true;
  select.replaceChildren(placeholder, new Option('Wpisz kod VCP…', 'custom'));
  addInputs(select, new Set([...monitor.inputs, ...(knownInputs.get(monitor.id) ?? [])]));
  select.value = String(monitor.current ?? '');
  dialog.showModal();
  select.focus();
  if (knownInputs.has(monitor.id)) return;
  loading.hidden = false;
  try {
    await readCapabilities();
    if (switchingMonitor !== monitor || !dialog.open) return;
    addInputs(select, knownInputs.get(monitor.id) ?? []);
    progress.textContent = '';
  } catch {
    if (switchingMonitor === monitor && dialog.open) {
      progress.textContent = 'Nie udało się odczytać listy wejść. Możesz wpisać kod ręcznie.';
    }
  } finally {
    if (switchingMonitor === monitor) loading.hidden = true;
  }
}

$('monitor-input').addEventListener('change', () => {
  $('input-code').hidden = $('monitor-input').value !== 'custom';
});
$('input-cancel').addEventListener('click', () => $('input-dialog').close());
$('input-form').addEventListener('submit', (event) => {
  event.preventDefault();
  if (busy) return;
  const monitor = switchingMonitor;
  let input;
  try {
    input = readInput($('monitor-input'), $('input-code'));
  } catch (error) {
    $('input-error').textContent = error.message;
    $('input-code').focus();
    return;
  }
  $('input-dialog').close();
  switchMonitor(monitor, input);
});

function switchMonitor(monitor, input) {
  return perform(async () => {
    const result = await api.switchInput(monitor.id, input);
    rememberRequestedInputs([{ monitorId: monitor.id, input }], [result]);
    return refreshAfterSwitch(monitorName(monitor) + ' · ' + inputName(input) + ' — ' + switchStatus(result));
  });
}

function openEditor(profile) {
  editing = profile;
  $('editor-title').textContent = profile ? 'Edytuj profil' : 'Nowy profil';
  $('name').value = profile?.name ?? '';
  $('editor-status').textContent = '';
  $('editor-progress').textContent = '';
  $('editor-loading').hidden = true;
  const saved = new Map(profile?.entries.map((entry) => [entry.monitorId, entry]));
  const targets = new Map(monitors.map((monitor) => [monitor.id, monitor]));
  for (const entry of saved.values()) {
    if (!targets.has(entry.monitorId)) {
      targets.set(entry.monitorId, { id: entry.monitorId, name: entry.name, inputs: [], offline: true });
    }
  }
  $('targets').replaceChildren();
  fields = Array.from(targets.values(), (monitor, index) => {
    const container = node('div', '', 'card');
    const select = node('select');
    const picker = node('div', '', 'input-picker');
    select.id = 'target-' + index;
    const label = node('label', monitorName(monitor) + (monitor.offline ? ' (niedostępny)' : ''));
    label.htmlFor = select.id;
    const prior = saved.get(monitor.id)?.input;
    const candidates = new Set([...monitor.inputs, ...(knownInputs.get(monitor.id) ?? [])]);
    if (prior) candidates.add(prior);
    select.add(new Option('Pomiń monitor', ''));
    for (const code of candidates) select.add(new Option(inputName(code), code));
    select.add(new Option('Wpisz kod VCP…', 'custom'));
    select.value = prior ?? '';
    const custom = node('input');
    custom.setAttribute('aria-label', 'Kod wejścia dla ' + monitor.name);
    custom.placeholder = 'np. 0x11';
    custom.hidden = true;
    select.addEventListener('change', () => { custom.hidden = select.value !== 'custom'; });
    picker.append(select);
    container.append(label, picker, custom);
    $('targets').append(container);
    return { monitor, select, custom };
  });
  $('capture').disabled = !monitors.some((monitor) => monitor.inputs.includes(monitor.current));
  $('editor').showModal();
  $('name').focus();
  if (monitors.some(({ id }) => !knownInputs.has(id))) {
    loadCapabilities();
  }
}

async function loadCapabilities() {
  $('editor-loading').hidden = false;
  try {
    await readCapabilities();
    for (const { monitor, select } of fields) {
      const inputs = knownInputs.get(monitor.id) ?? [];
      addInputs(select, inputs);
    }
    $('editor-progress').textContent = '';
  } catch {
    $('editor-progress').textContent = 'Nie udało się odczytać listy wejść. Możesz wpisać kod ręcznie.';
  } finally {
    $('editor-loading').hidden = true;
  }
}

$('capture').addEventListener('click', () => {
  for (const { monitor, select, custom } of fields) {
    if (!monitor.inputs.includes(monitor.current)) continue;
    select.value = monitor.current;
    custom.hidden = true;
  }
});
$('cancel').addEventListener('click', () => $('editor').close());
$('profiles-nav').addEventListener('click', () => showView('profiles'));
$('monitors-nav').addEventListener('click', () => showView('monitors'));
$('settings-nav').addEventListener('click', () => showView('settings'));
$('autostart-setting').addEventListener('change', (event) => {
  const enabled = event.target.checked;
  runSettings(() => api.setAutostart(enabled), enabled ? 'Autostart włączony.' : 'Autostart wyłączony.');
});
$('shortcut-setting').addEventListener('change', (event) => {
  const shortcut = event.target.value;
  runSettings(() => api.setShortcut(shortcut), 'Ustawiono skrót ' + shortcut.replace('Control', 'Ctrl') + '.');
});
api.onSettingsChanged((next) => {
  settings = next;
  renderSettings();
});
$('new').addEventListener('click', () => openEditor());
$('export').addEventListener('click', () => perform(async () => {
  return await api.exportProfiles() ? 'Profile wyeksportowane.' : '';
}));
$('import').addEventListener('click', () => perform(async () => {
  const result = await api.importProfiles();
  if (!result) return '';
  profiles = result.profiles;
  return 'Dodano: ' + result.added + '. Pominięto identyczne: ' + result.skipped + '.';
}));
$('refresh').addEventListener('click', () => perform(refresh, 'Lista monitorów odświeżona.'));
$('refresh-inputs').addEventListener('click', () => perform(() => readCapabilities(true), 'Listy wejść odczytano ponownie.'));
$('identify').addEventListener('click', async () => {
  try {
    const count = await api.identify();
    if (!busy) $('status').textContent = 'Wyświetlono numery na ekranach (' + count + '/' + monitors.length + ').';
  } catch (error) {
    if (!busy) $('status').textContent = errorText(error);
  }
});
$('form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (busy) return;
  const entries = [];
  for (const { monitor, select, custom } of fields) {
    if (!select.value) continue;
    try {
      entries.push({ monitorId: monitor.id, name: monitor.name, input: readInput(select, custom) });
    } catch (error) {
      $('editor-status').textContent = error.message;
      custom.focus();
      return;
    }
  }
  setBusy(true);
  try {
    profiles = await api.save({ id: editing?.id, name: $('name').value, entries });
    $('editor').close();
    $('status').textContent = 'Profil zapisany.';
  } catch (error) {
    $('editor-status').textContent = errorText(error);
  } finally {
    setBusy(false);
    render();
  }
});

$('demo').hidden = !demo;
api.onDisplaysChanged(() => scheduleMonitorRefresh());
api.onTrayApplied((entries, results) => {
  rememberRequestedInputs(entries, results);
  if (busy) scheduleMonitorRefresh(switchFollowUpScans);
  else perform(() => refreshAfterSwitch('Profil zastosowany z menu zasobnika.'));
});
perform(async () => {
  profiles = await api.list();
  await refresh();
});

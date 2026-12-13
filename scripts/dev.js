const { spawn } = require('node:child_process');
const { createHash } = require('node:crypto');
const { readFileSync, readdirSync, watch } = require('node:fs');
const path = require('node:path');
const electron = require('electron');
const { productName } = require('../package.json');

const root = path.join(__dirname, '..');
const entryFiles = new Set(['main.js', 'preload.js']);
const sourceDirectories = ['hardware', 'ui'];
const sourceExtensions = new Set(['.cs', '.ps1', '.html', '.css', '.js']);
let snapshot = sourceSnapshot();
let child;
let timer;
let restart = false;
let stopped = false;

function launch() {
  restart = false;
  child = spawn(electron, ['.', ...process.argv.slice(2)], { cwd: root, stdio: 'inherit' });
  child.once('error', (error) => {
    console.error(error.message);
    stop(1);
  });
  child.once('close', (code) => {
    child = undefined;
    if (stopped) return;
    if (restart) launch();
    else stop(code ?? 1);
  });
}

function sourceSnapshot() {
  const sources = [...entryFiles];
  for (const directory of sourceDirectories) {
    for (const entry of readdirSync(path.join(root, directory), { withFileTypes: true })) {
      if (entry.isFile() && sourceExtensions.has(path.extname(entry.name))) {
        sources.push(path.join(directory, entry.name));
      }
    }
  }

  const hash = createHash('sha256');
  for (const file of sources.sort()) {
    let contents;
    try {
      contents = readFileSync(path.join(root, file));
    } catch (error) {
      // Editors can replace a file atomically between the directory scan and this read.
      if (error.code === 'ENOENT') continue;
      throw error;
    }
    hash.update(file).update('\0').update(contents).update('\0');
  }
  return hash.digest('hex');
}

function scheduleRestart() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    let next;
    try {
      next = sourceSnapshot();
    } catch (error) {
      console.error('Nie udało się sprawdzić zmian: ' + error.message);
      return;
    }
    if (next === snapshot) return;
    snapshot = next;
    console.log('Przeładowuję ' + productName + '…');
    restart = true;
    child?.kill();
  }, 200);
}

const watchers = [
  watch(root, (_event, file) => {
    if (!file || entryFiles.has(file)) scheduleRestart();
  }),
  ...sourceDirectories.map((directory) => watch(path.join(root, directory), scheduleRestart)),
];

function stop(code) {
  if (stopped) return;
  stopped = true;
  clearTimeout(timer);
  for (const watcher of watchers) watcher.close();
  child?.kill();
  process.exitCode = code;
}

for (const watcher of watchers) {
  watcher.on('error', (error) => {
    console.error(error.message);
    stop(1);
  });
}
process.once('SIGINT', () => stop(0));
process.once('SIGTERM', () => stop(0));
launch();

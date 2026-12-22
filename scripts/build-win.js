const { spawnSync } = require('node:child_process');
const { existsSync } = require('node:fs');
const fs = require('node:fs/promises');
const path = require('node:path');
const metadata = require('../package.json');

const root = path.join(__dirname, '..');
const dist = path.join(root, 'dist');
const x64Machine = 0x8664;

function findInnoSetup() {
  const configured = process.env.INNO_SETUP_COMPILER;
  if (configured) {
    if (!existsSync(configured)) throw new Error('Nie znaleziono ISCC.exe wskazanego przez INNO_SETUP_COMPILER.');
    return path.resolve(configured);
  }

  const programDirectories = [
    process.env.ProgramW6432, process.env.ProgramFiles, process.env['ProgramFiles(x86)'],
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs'),
  ].filter(Boolean);
  const directories = [
    ...(process.env.PATH ?? '').split(path.delimiter).filter(Boolean),
    ...programDirectories.flatMap((directory) =>
      ['Inno Setup 7', 'Inno Setup 6'].map((name) => path.join(directory, name))),
  ];
  const compiler = directories.map((directory) => path.join(directory, 'ISCC.exe')).find(existsSync);
  if (!compiler) throw new Error('Zainstaluj Inno Setup lub wskaż ISCC.exe w zmiennej INNO_SETUP_COMPILER.');
  return compiler;
}

async function writeExecutable(source, destination, x64Only) {
  const { Data, NtExecutable, NtExecutableResource, Resource } = await import('resedit');
  const executable = NtExecutable.from(await fs.readFile(source), { ignoreCert: true });
  if (x64Only && executable.newHeader.fileHeader.machine !== x64Machine) {
    throw new Error('Instalator wymaga dystrybucji Electron x64.');
  }
  const resources = NtExecutableResource.from(executable);
  const [version] = Resource.VersionInfo.fromEntries(resources.entries);
  for (const language of version.getAllLanguagesForStringValues()) {
    version.setStringValues(language, {
      FileDescription: metadata.productName,
      ProductName: metadata.productName,
      InternalName: metadata.name,
      OriginalFilename: path.basename(destination),
    });
  }
  version.outputToResourceEntries(resources.entries);
  const icon = Data.IconFile.from(await fs.readFile(path.join(__dirname, '..', 'assets', 'monitor.ico')));
  const [iconGroup] = Resource.IconGroupEntry.fromEntries(resources.entries);
  Resource.IconGroupEntry.replaceIconsForResource(
    resources.entries, iconGroup.id, iconGroup.lang, icon.icons.map(({ data }) => data),
  );
  resources.outputResource(executable);
  await fs.writeFile(destination, Buffer.from(executable.generate()));
}

async function build(output, { x64Only = false } = {}) {
  const electron = require('electron');
  const app = path.join(output, 'resources', 'app');
  const executable = path.join(output, metadata.productName + '.exe');

  await fs.mkdir(app, { recursive: true });
  for (const entry of await fs.readdir(path.dirname(electron))) {
    if (entry === 'electron.exe') {
      await writeExecutable(electron, executable, x64Only);
    } else {
      await fs.cp(path.join(path.dirname(electron), entry), path.join(output, entry), { recursive: true });
    }
  }
  for (const entry of ['main.js', 'preload.js', 'assets', 'hardware', 'ui']) {
    await fs.cp(path.join(root, entry), path.join(app, entry), { recursive: true });
  }
  const { name, productName, version, main } = metadata;
  await fs.writeFile(path.join(app, 'package.json'), JSON.stringify({ name, productName, version, main }, null, 2));
  return executable;
}

async function buildInstaller() {
  const compiler = findInnoSetup();
  await fs.mkdir(dist, { recursive: true });
  const output = await fs.realpath(dist);
  const staging = await fs.mkdtemp(path.join(output, '.installer-'));
  try {
    await build(staging, { x64Only: true });
    const setup = path.join(__dirname, 'displayx.iss');
    const compilation = spawnSync(compiler, [
      `/DAppVersion=${metadata.version}`, `/DAppSource=${staging}`, `/O${output}`, setup,
    ], { stdio: 'inherit', windowsHide: true });
    if (compilation.error) throw compilation.error;
    if (compilation.status !== 0) throw new Error('Inno Setup nie zbudował instalatora.');
    return path.join(output, 'DisplayX-Setup.exe');
  } finally {
    const temporary = await fs.realpath(staging);
    if (temporary !== staging || path.dirname(temporary) !== output) {
      throw new Error('Nieoczekiwane położenie katalogu tymczasowego instalatora.');
    }
    await fs.rm(temporary, { recursive: true });
  }
}

async function run() {
  if (process.platform !== 'win32') throw new Error('Zbuduj wersję Windows na komputerze z systemem Windows.');
  const artifact = process.argv.includes('--installer')
    ? await buildInstaller()
    : await build(path.join(dist, metadata.productName));
  console.log(artifact);
}

run().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});

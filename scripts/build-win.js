const fs = require('node:fs/promises');
const path = require('node:path');
const metadata = require('../package.json');

async function writeExecutable(source, destination) {
  const { Data, NtExecutable, NtExecutableResource, Resource } = await import('resedit');
  const executable = NtExecutable.from(await fs.readFile(source), { ignoreCert: true });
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

async function build() {
  if (process.platform !== 'win32') {
    throw new Error('Zbuduj wersję Windows na komputerze z systemem Windows.');
  }

  const electron = require('electron');
  const root = path.join(__dirname, '..');
  const output = path.join(root, 'dist', metadata.productName);
  const app = path.join(output, 'resources', 'app');
  const executable = path.join(output, metadata.productName + '.exe');

  await fs.mkdir(app, { recursive: true });
  for (const entry of await fs.readdir(path.dirname(electron))) {
    if (entry === 'electron.exe') {
      await writeExecutable(electron, executable);
    } else {
      await fs.cp(path.join(path.dirname(electron), entry), path.join(output, entry), { recursive: true });
    }
  }
  for (const entry of ['main.js', 'preload.js', 'assets', 'hardware', 'ui']) {
    await fs.cp(path.join(root, entry), path.join(app, entry), { recursive: true });
  }
  const { name, productName, version, main } = metadata;
  await fs.writeFile(path.join(app, 'package.json'), JSON.stringify({ name, productName, version, main }, null, 2));
  console.log(executable);
}

build().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});

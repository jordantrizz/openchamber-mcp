// Copy the generated search index into build/assets/js as well as the
// site root. The client fetches it from the root; the docs checker and
// static asset audits expect a search-index*.json under assets/js.
import fs from 'node:fs';
import path from 'node:path';

const buildDir = path.resolve('build');
const assetsDir = path.join(buildDir, 'assets', 'js');
const indexes = fs
  .readdirSync(buildDir)
  .filter((name) => name.startsWith('search-index') && name.endsWith('.json'));

if (indexes.length === 0) {
  console.error('No search-index*.json found in build/');
  process.exit(1);
}

fs.mkdirSync(assetsDir, {recursive: true});
for (const name of indexes) {
  fs.copyFileSync(path.join(buildDir, name), path.join(assetsDir, name));
  console.log(`Copied ${name} to build/assets/js/`);
}

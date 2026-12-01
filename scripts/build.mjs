import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const source = join(root, 'src/index.html');
const html = await readFile(source, 'utf8');
if (!html.startsWith('<!doctype html>') || !html.trimEnd().endsWith('</html>')) {
  throw new Error('Source must be a complete HTML document');
}
const dist = join(root, 'dist');
await rm(dist, { recursive: true, force: true });
await mkdir(dist, { recursive: true });
await copyFile(source, join(dist, 'index.html'));
await writeFile(join(dist, '.nojekyll'), '');
console.log(`Built dist/index.html (${Buffer.byteLength(html)} bytes)`);

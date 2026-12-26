// Removes one generated folder, so files deleted from src never linger in a build.
import { rmSync } from 'node:fs';

const target = process.argv[2];
if (target !== 'dist' && target !== 'build') {
  console.error('Usage: node scripts/clean.mjs dist|build');
  process.exit(2);
}
rmSync(new URL(`../${target}`, import.meta.url), { recursive: true, force: true });

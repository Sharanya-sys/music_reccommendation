import { readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const rootDir = process.cwd();
const testsDir = resolve(rootDir, 'tests');
const tsxCli = resolve(rootDir, 'node_modules', 'tsx', 'dist', 'cli.mjs');

const testFiles = readdirSync(testsDir)
  .filter((name) => name.endsWith('.test.ts') || name.endsWith('.test.tsx'))
  .sort()
  .map((name) => join('tests', name));

if (testFiles.length === 0) {
  console.error('No test files found in tests/.');
  process.exit(1);
}

const result = spawnSync(
  process.execPath,
  [tsxCli, '--test', ...testFiles],
  {
    cwd: rootDir,
    stdio: 'inherit',
    env: {
      ...process.env,
      NODE_ENV: 'test',
    },
  }
);

if (result.error) {
  console.error(`Failed to execute tests: ${result.error.message}`);
  process.exit(1);
}

process.exit(result.status ?? 1);

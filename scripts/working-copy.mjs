import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, lstatSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';

export function copyWorkingTree(target) {
  const files = execFileSync(
    'git',
    ['ls-files', '--cached', '--others', '--exclude-standard', '-z'],
    { encoding: 'utf8' }
  ).split('\0');
  for (const file of new Set(files)) {
    if (
      !file ||
      /^(?:\.worktrees|\.cindy-worktrees|\.verify|node_modules)\//.test(file) ||
      !existsSync(file) ||
      !lstatSync(file).isFile() ||
      (file.startsWith('.env') && file !== '.env.example')
    )
      continue;
    const dest = join(target, file);
    mkdirSync(dirname(dest), { recursive: true });
    copyFileSync(file, dest);
  }
}

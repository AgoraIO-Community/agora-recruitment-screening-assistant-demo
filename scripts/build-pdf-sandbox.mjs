import { spawnSync } from 'node:child_process';
import { rmSync } from 'node:fs';

if (process.platform === 'linux' && process.env.VERCEL !== '1') {
  const output = 'node_modules/interview-pdf-sandbox';
  rmSync(output, { force: true });
  const build = spawnSync(
    'cc',
    ['-O2', '-Wall', '-Werror', 'scripts/pdf-sandbox.c', '-o', output],
    { stdio: 'inherit' },
  );
  if (build.status !== 0) {
    console.warn(
      'PDF isolation unavailable. Install a C compiler and Linux headers and reinstall, or use paste or Sample.',
    );
  }
}

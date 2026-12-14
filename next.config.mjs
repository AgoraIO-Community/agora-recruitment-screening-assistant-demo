import { dirname, join } from 'node:path';
import { copyFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const rootDir = dirname(fileURLToPath(import.meta.url));

// A child process cannot use the Next module loader. Trace regular files,
// including the three pinned CommonJS entry points, without pnpm store links.
const pdfFiles = [
  'lib/interview/pdf-worker.mjs',
  'node_modules/pdf-lib/dist/pdf-lib.min.js',
  'node_modules/pdf-lib/LICENSE.md',
  'node_modules/@embedpdf/pdfium/LICENSE',
  'node_modules/@embedpdf/pdfium/LICENSE.pdfium',
  'node_modules/@embedpdf/pdfium/dist/index.browser.js',
  'node_modules/@embedpdf/pdfium/dist/pdfium.wasm',
  ...['quickjs-emscripten-core', '@jitl/quickjs-singlefile-cjs-release-sync', '@jitl/quickjs-ffi-types']
    .flatMap((pkg) => ['package.json', 'dist/index.js', 'LICENSE'].map((file) => 'node_modules/' + pkg + '/' + file)),
];

/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'standalone',
  env: { NEXT_PUBLIC_INTERVIEW_VERCEL: process.env.VERCEL === '1' ? '1' : '0' },
  devIndicators: false,
  agentRules: false,
  outputFileTracingExcludes: {
    '/api/candidate-intake': ['./docs/evidence/**/*'],
  },
  outputFileTracingIncludes: {
    '/api/candidate-intake': [
      ...pdfFiles.map((file) => './.next-pdf/' + file),
      './node_modules/interview-pdf-sandbox',
    ],
  },
  images: {
    unoptimized: true,
  },
  turbopack: {
    root: rootDir,
  },
  experimental: {
    webpackBuildWorker: true,
    parallelServerBuildTraces: true,
    parallelServerCompiles: true,
  },
};

export default function config(phase) {
  if (phase === 'phase-production-build') {
    for (const file of pdfFiles) {
      const target = join(rootDir, '.next-pdf', file);
      mkdirSync(dirname(target), { recursive: true });
      copyFileSync(join(rootDir, file), target);
    }
    nextConfig.env.INTERVIEW_PDF_PACKAGED = '1';
  }
  return nextConfig;
}

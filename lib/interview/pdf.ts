import { serverless, pdfLimit } from './runtime';
import { execFile } from 'node:child_process';
import { accessSync, constants } from 'node:fs';
import path from 'node:path';

// Resolve the application once, before a request can change the working directory.
const packaged = process.env.INTERVIEW_PDF_PACKAGED === '1';
const appRoot = process.env.NEXT_RUNTIME
  ? process.env.LAMBDA_TASK_ROOT || process.cwd()
  : path.resolve(__dirname, '../..');
const root = packaged ? path.join(appRoot, '.next-pdf') : appRoot;
const worker = path.join(root, 'lib/interview/pdf-worker.mjs');
const assets = [
  path.join(root, 'node_modules/pdf-lib/dist/pdf-lib.min.js'),
  path.join(root, 'node_modules/@embedpdf/pdfium/dist/index.browser.js'),
  path.join(root, 'node_modules/@embedpdf/pdfium/dist/pdfium.wasm'),
];
const packages = [
  'quickjs-emscripten-core',
  '@jitl/quickjs-singlefile-cjs-release-sync',
  '@jitl/quickjs-ffi-types',
].map((name) => path.join(root, 'node_modules', name));

export class PdfFailure extends Error {
  constructor(readonly stage: string, readonly exit?: number | string, readonly signal?: string | null) {
    super('PDF processing failed');
  }
}

export function sandboxCommand() {
  if (serverless()) return { command: process.execPath, args: [] };
  if (process.platform === 'darwin')
    return {
      command: '/usr/bin/sandbox-exec',
      args: ['-p', '(version 1)(allow default)(deny network*)', process.execPath],
    };
  if (process.platform === 'linux')
    return {
      command: path.join(appRoot, 'node_modules/interview-pdf-sandbox'),
      args: [process.execPath],
    };
  throw new PdfFailure('isolation');
}

let workers = 0;
export async function parsePdf(bytes: Buffer, timeout = 6500) {
  if (workers >= 2) throw new PdfFailure('capacity');
  if (
    bytes.length > pdfLimit() ||
    !/^%PDF-(?:1\.[0-7]|2\.0)[\r\n]/.test(bytes.subarray(0, 12).toString('latin1')) ||
    !/startxref\s+\d+\s+%%EOF\s*$/.test(bytes.subarray(-1024).toString('latin1'))
  )
    throw new PdfFailure('envelope');
  const xref = Number(/startxref\s+(\d+)/.exec(bytes.subarray(-1024).toString('latin1'))?.[1]);
  if (
    !Number.isSafeInteger(xref) ||
    xref < 9 ||
    !/^(xref\s|\d+\s+\d+\s+obj\b)/.test(bytes.subarray(xref, xref + 40).toString('latin1'))
  )
    throw new PdfFailure('xref');
  for (const file of [worker, ...assets, ...packages.map((pkg) => path.join(pkg, 'dist/index.js'))]) {
    try {
      accessSync(file, constants.R_OK);
    } catch {
      throw new PdfFailure('asset:' + path.relative(root, file));
    }
  }
  const sandbox = sandboxCommand();
  workers++;
  try {
    return await new Promise<string>((resolve, reject) => {
      const child = execFile(
        /* turbopackIgnore: true */ sandbox.command,
        [
          ...sandbox.args,
          '--permission',
          // Keep QuickJS imports on the allowlisted package paths under pnpm.
          '--preserve-symlinks',
          ...[...packages, worker, ...assets].map((file) => '--allow-fs-read=' + file),
          '--max-old-space-size=96',
          '--wasm-max-mem-pages=2048',
          '--no-addons',
          worker,
          ...assets,
          serverless() ? 'wasm' : 'kernel',
        ],
        {
          env: { NODE_ENV: 'production' },
          timeout,
          killSignal: 'SIGKILL',
          maxBuffer: 128000,
          encoding: 'utf8',
        },
        (error, result) => {
          if (error) {
            const phases: Record<number, string> = {
              10: 'isolation', 11: 'input', 12: 'quickjs', 13: 'structure',
              14: 'wasm', 15: 'renderer', 16: 'visibility',
            };
            const stage = error.killed ? 'timeout' : phases[Number(error.code)] || 'launch';
            reject(new PdfFailure(stage, error.code ?? undefined, error.signal));
          } else if (!result.trim() || result.length > 30000) reject(new PdfFailure('output'));
          else resolve(result);
        },
      );
      child.stdin?.on('error', () => child.kill('SIGKILL'));
      child.stdin?.end(bytes);
    });
  } finally {
    workers--;
  }
}

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';

const name = 'recruitment-screening-assistant-smoke-' + randomUUID().slice(0, 8);
const image =
  process.env.DOCKER_IMAGE || 'agoraio-community/agora-recruitment-screening-assistant-demo:local';
const appId = '0123456789abcdef0123456789abcdef';
const certificate = 'fedcba9876543210fedcba9876543210';
const check = { path: '/api/generate-agora-token', method: 'GET', status: 200 };
function docker(args, options = {}) {
  const result = spawnSync('docker', args, { encoding: 'utf8', ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(result.stderr || result.stdout || 'docker failed');
  return result.stdout?.trim();
}
let started = false;
try {
  docker(['build', '--build-arg', 'NEXT_PUBLIC_AGORA_APP_ID=' + appId, '-t', image, '.'], {
    stdio: 'inherit',
  });
  docker([
    'run',
    '-d',
    '--name',
    name,
    '-p',
    '127.0.0.1::3000',
    '-e',
    'NEXT_PUBLIC_AGORA_APP_ID=' + appId,
    '-e',
    'NEXT_AGORA_APP_CERTIFICATE=' + certificate,
    image,
  ]);
  started = true;
  const port = docker(['port', name, '3000/tcp']).split(':').at(-1);
  const origin = 'http://127.0.0.1:' + port;
  let ready = false;
  for (let attempt = 0; attempt < 60; attempt++) {
    try {
      const response = await fetch(origin, { signal: AbortSignal.timeout(2000) });
      if (response.ok) {
        ready = true;
        break;
      }
    } catch {
      /* Retry only while the new container starts. */
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  assert.ok(ready, 'Container did not serve the home page.');
  const response = await fetch(origin + check.path, {
    method: check.method,
    headers: { 'Content-Type': 'application/json', 'x-interview-owner': randomUUID() },
    ...(check.body ? { body: JSON.stringify(check.body) } : {}),
    signal: AbortSignal.timeout(10000),
  });
  const body = await response.text();
  assert.equal(response.status, check.status, body);
  assert.ok(JSON.parse(body), 'Expected a JSON token response.');
  // Docker CI runs before installing host dependencies. Build a tiny
  // one-page fictional document using the built-in PDF Helvetica font.
  const stream = 'BT /F1 12 Tf 50 720 Td (Fictional mobile engineer in Seattle) Tj ET';
  let pdf = '%PDF-1.4\n';
  const offsets = [];
  for (const obj of [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Length ' + stream.length + ' >>\nstream\n' + stream + '\nendstream',
  ]) {
    offsets.push(pdf.length);
    pdf += offsets.length + ' 0 obj\n' + obj + '\nendobj\n';
  }
  const xref = pdf.length;
  pdf += 'xref\n0 6\n0000000000 65535 f \n';
  for (const offset of offsets) pdf += String(offset).padStart(10, '0') + ' 00000 n \n';
  pdf += 'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n';
  const intake = await fetch(origin + '/api/candidate-intake', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/pdf',
      'x-file-extension': '.pdf',
      'x-interview-owner': randomUUID(),
    },
    signal: AbortSignal.timeout(10000),
    body: Buffer.from(pdf),
  });
  assert.equal(intake.status, 200, 'Linux PDF sandbox did not return an extracted profile');
  assert.match((await intake.json()).profile.experience, /mobile engineer/);
  console.log('Linux PDF worker passed with its required network-denial check.');
  console.log(
    'Docker image, HTTP startup and token route passed: agora-recruitment-screening-assistant-demo. No live Agora call was made.',
  );
} catch (error) {
  if (started) console.error(docker(['logs', name]));
  throw error;
} finally {
  if (started) docker(['rm', '-f', name]);
}

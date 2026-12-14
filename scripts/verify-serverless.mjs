// One OS process per request, no shared application memory. When passed a
// Vercel output directory, invoke the actual bundled Next.js route exports.
import { fork } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { PDFDocument, rgb } from 'pdf-lib';

const jobId = '11111111-2222-4333-8444-555555555555';
const job = {
  uuid: jobId,
  url: 'https://ats.rippling.com/agora/jobs/' + jobId,
  board: { slug: 'agora' },
  name: 'Fictional Support Engineer',
  workLocation: { label: 'Seattle, WA' },
  description: {
    role: 'Help customers investigate audio issues and follow through on a resolution.',
  },
};
const self = fileURLToPath(import.meta.url);

async function worker({ route, body, headers, provider, mode, bundle, channel }) {
  let publish,
    tools,
    agentName,
    lookups = 0;
  const url = 'http://localhost/api/' + route;
  const endpoint = route.split('?')[0];
  const prefix = '/platform/api/ats/v1/board/agora/jobs';
  globalThis.fetch = async (input, init) => {
    const req = new Request(input, init);
    const { hostname, pathname, searchParams } = new URL(req.url);
    if (hostname === 'api.rippling.com' && pathname.startsWith(prefix))
      return Response.json(pathname === prefix ? [job] : job);
    assert.ok(['api.agora.io', 'api-us-west-1.agora.io'].includes(hostname));
    if (pathname.endsWith('/agents')) {
      lookups++;
      assert.equal(req.method, 'GET');
      assert.equal(req.cache, 'no-store');
      assert.equal(searchParams.get('channel'), channel);
      assert.equal(searchParams.get('limit'), '2');
      assert.ok(req.headers.get('authorization')?.startsWith('agora token='));
      if (mode === 'offline') return new Response(null, { status: 503 });
      const list = provider ? [{ agent_id: provider.id, status: provider.status }] : [];
      if (mode === 'ambiguous') list.push({ agent_id: 'other', status: 'RUNNING' });
      return Response.json({ data: { count: list.length, list } });
    }
    if (pathname.endsWith('/join')) {
      const data = await req.json();
      agentName = data.name;
      const refs = JSON.parse(data.properties.llm.system_messages[1].content);
      assert.equal(
        refs.untrusted_candidate_provided_profile.experience,
        'Mobile Engineer at Cascade Labs',
      );
      assert.equal(data.properties.channel, channel);
      tools = data.properties.llm.tools;
      if (mode === 'race') return Response.json({ reason: 'conflict' }, { status: 409 });
      return Response.json({ agent_id: 'mock-runtime-id', state: 'RUNNING' });
    }
    if (pathname.endsWith('/channel_messages')) {
      assert.equal(req.method, 'POST');
      const data = await req.json();
      assert.equal(data.channel_name, channel);
      assert.equal(data.enable_historical_messaging, false);
      publish = data.payload;
      return Response.json({ code: 'message_sent' });
    }
    if (pathname.endsWith('/leave')) {
      assert.ok(pathname.endsWith('/mock-runtime-id/leave'));
      if (mode === 'gone') return Response.json({ reason: 'not found' }, { status: 404 });
      return new Response(null, { status: 200 });
    }
    throw Error('unexpected request');
  };
  let api;
  if (bundle) {
    const root = realpathSync(path.join(bundle, 'functions/api', endpoint + '.func'));
    process.chdir(root);
    if (endpoint === 'candidate-intake') {
      for (const asset of [
        'lib/interview/pdf-worker.mjs',
        'node_modules/pdf-lib/dist/pdf-lib.min.js',
        'node_modules/@embedpdf/pdfium/dist/pdfium.wasm',
        'node_modules/@embedpdf/pdfium/dist/index.browser.js',
        'node_modules/quickjs-emscripten-core/dist/index.js',
        'node_modules/@jitl/quickjs-ffi-types/dist/index.js',
        'node_modules/@jitl/quickjs-singlefile-cjs-release-sync/dist/index.js',
      ])
        assert.equal(realpathSync(path.join('.next-pdf', asset)), path.join(root, '.next-pdf', asset));
      assert.equal(existsSync('node_modules/interview-pdf-sandbox'), false);
      assert.equal(existsSync('.env.local'), false);
    }
    api = createRequire(self)(path.join(root, '.next/server/app/api', endpoint, 'route.js'))
      .routeModule.userland;
  } else api = await import('../app/api/' + endpoint + '/route.ts');
  if (mode === 'different-cwd') process.chdir(path.dirname(process.cwd()));
  const method = body === undefined ? 'GET' : 'POST';
  const req = new Request(url, {
    method,
    headers,
    body: body instanceof Uint8Array ? body : JSON.stringify(body),
  });
  const diagnostics = [];
  if (mode === 'diagnostic') {
    process.env.VERCEL_ENV = 'preview';
    console.warn = (label, event) => {
      if (label === 'PDF intake rejected') diagnostics.push(event);
    };
  }
  const result = await api[method](req);
  process.send({
    status: result.status,
    diagnostics,
    json: await result.json(),
    lookups,
    publish,
    tools,
    agentName,
    pid: process.pid,
  });
}
if (process.argv[2] === '--isolated') {
  process.once('message', (input) =>
    worker(input).catch((e) => {
      console.error('Fixture failed:', e.name, e.code ?? '');
      process.exitCode = 1;
      process.disconnect();
    }),
  );
} else {
  const bundle = process.argv[2] ? path.resolve(process.argv[2]) : undefined;
  const pids = new Set();
  const owner = randomUUID();
  const env = {
    NODE_ENV: 'production',
    VERCEL: '1',
    NEXT_PUBLIC_AGORA_APP_ID: '0'.repeat(32),
    NEXT_AGORA_APP_CERTIFICATE: '1'.repeat(32),
    AGORA_CUSTOMER_ID: 'fixture',
    AGORA_CUSTOMER_SECRET: 'fixture',
    INTERVIEW_TOOL_ORIGIN: 'https://interview.example.test',
    TSX_DISABLE_CACHE: '1',
    NEXT_TELEMETRY_DISABLED: '1',
  };
  let channel;
  function call(route, body, extra = {}, options = {}) {
    return new Promise((resolve, reject) => {
      const child = fork(self, ['--isolated'], {
        env,
        serialization: 'advanced',
        silent: true,
        timeout: 17000,
      });
      const headers = { 'Content-Type': 'application/json', 'x-interview-owner': owner, ...extra };
      child.stdout.resume();
      child.stderr.resume();
      child.on('error', reject);
      let result;
      child.on('message', (msg) => {
        result = msg;
        child.disconnect();
      });
      child.on('exit', (code) => {
        if (code !== 0 || !result) return reject(Error('isolated request failed: ' + route));
        pids.add(result.pid);
        resolve(result);
      });
      child.send({ route, body, headers, bundle, channel, ...options });
    });
  }
  const pdf = await PDFDocument.create();
  const page = pdf.addPage();
  page.drawText('Software Engineer at Cascade Labs', { x: 32, y: 720, size: 12 });
  const upload = (data, options) =>
    call('candidate-intake', data, {
      'Content-Type': 'application/pdf',
      'x-file-extension': '.pdf',
    }, options);
  const original = await upload(await pdf.save());
  assert.equal(original.status, 200, 'portable sandbox extraction');
  const moved = await upload(await pdf.save(), { mode: 'different-cwd' });
  assert.equal(moved.status, 200, 'PDF loading is independent of the request working directory');
  assert.deepEqual(moved.json.profile, original.json.profile);
  pdf.addPage().drawText('Non-visible text', { x: 32, y: 680, color: rgb(1, 1, 1) });
  const hidden = await upload(await pdf.save(), { mode: 'diagnostic' });
  assert.equal(hidden.status, 422);
  assert.deepEqual(Object.keys(hidden.json), ['error']);
  assert.equal(hidden.diagnostics.length, 1);
  assert.equal(hidden.diagnostics[0].stage, 'visibility');
  assert.equal(hidden.diagnostics[0].exit, 16);
  assert.doesNotMatch(JSON.stringify(hidden.diagnostics), /Non-visible|Cascade|Engineer/);
  const large = await PDFDocument.create();
  large.addPage().drawText('Fictional engineering project in Seattle', { x: 30, y: 740, size: 12 });
  large.context.register(large.context.stream(new Uint8Array(4497000)));
  const fixture = Buffer.from(await large.save({ useObjectStreams: false }));
  const xref = fixture.lastIndexOf('startxref');
  assert.ok(xref > 0 && fixture.length <= 4500000);
  const limitFile = Buffer.concat([
    fixture.subarray(0, xref),
    Buffer.alloc(4500000 - fixture.length, 32),
    fixture.subarray(xref),
  ]);
  assert.equal((await upload(limitFile)).status, 200, 'valid 4.5 MB PDF');
  assert.equal((await upload(Buffer.concat([limitFile, Buffer.from('\n')]))).status, 422);

  console.log('PASS portable PDF processing, visibility checks and request limit');
  const role = (await call('jobs?id=' + jobId)).json.data;
  const selection = { id: jobId, hash: role.hash };
  const review = (
    await call('candidate-intake', {
      action: 'edit',
      profile: { ...original.json.profile, experience: 'Mobile Engineer at Cascade Labs' },
    })
  ).json;
  const connection = (await call('generate-agora-token')).json;
  channel = connection.channel;
  const proof = (
    await call('candidate-intake', {
      action: 'approve',
      profile: review.profile,
      revision: review.revision,
      connection: connection.connection,
      job: selection,
      confirmed: true,
    })
  ).json;
  const input = {
    consent: true,
    owner,
    requester_id: connection.uid,
    channel_name: channel,
    connection: connection.connection,
    job: selection,
    approval: proof.approval,
  };
  assert.equal((await call('invite-agent', { ...input, owner: randomUUID() })).status, 403);
  const invite = await call('invite-agent', input);
  assert.equal(invite.status, 200, 'invite');
  assert.equal(invite.lookups, 1);
  assert.match(invite.agentName, /^screen_[0-9a-f]{32}$/);
  const active = { id: invite.json.agent_id, status: 'RUNNING' };
  assert.equal((await call('invite-agent', input, {}, { provider: active })).status, 409);
  const race = await call('invite-agent', input, {}, { mode: 'race' });
  assert.equal(race.agentName, invite.agentName);
  assert.equal(race.status, 409);
  const { openEvent } = await import('../lib/interview/delivery.ts');
  const { publisher } = await import('../lib/interview/contracts.ts');
  const args = [
    { topic: 'Experience', skipped: '' },
    { examples: 'I led onboarding.', preferences: '', unanswered: '', followUp: '' },
    { reason: 'candidate_requested_stop' },
  ];
  const invoke = (i, provider = active, mode = 'ok', id = 'call-' + i) =>
    call(
      'interview-tool',
      args[i],
      { ...invite.tools[i].server.headers, 'X-Tool-Call': id },
      { provider, mode },
    );
  const read = (result, agentId = active.id) =>
    openEvent(
      { publisher, channelName: channel, message: result.publish },
      channel,
      invite.json.deliveryKey,
      agentId,
    );
  for (const [index, t] of invite.tools.entries()) {
    const callback = await invoke(index);
    assert.equal(callback.status, 200, 'valid callback ' + index);
    assert.equal(callback.lookups, 1);
    assert.equal((await read(callback))?.name, t.function.name);
    assert.equal(await read(callback, 'other-agent'), undefined);
    assert.equal((await read(await invoke(index))).id, (await read(callback)).id);
  }
  for (const mode of ['offline', 'ambiguous']) {
    const denied = await invoke(0, active, mode);
    assert.equal(denied.status, 503);
    assert.equal(denied.publish, undefined);
  }
  const stop = { agent_id: active.id, stop: invite.json.stop };
  assert.equal((await call('stop-conversation', stop)).status, 200);
  assert.equal((await call('stop-conversation', stop, {}, { mode: 'gone' })).status, 200);
  for (const state of ['STARTING', 'STOPPING', 'STOPPED', 'FAILED', null]) {
    const denied = await invoke(0, state ? { ...active, status: state } : null);
    assert.equal(denied.status, 403);
    assert.equal(denied.publish, undefined);
  }
  console.log(
    'PASS',
    bundle ? 'Vercel bundle' : 'source',
    pids.size,
    'isolated processes: approval, invite, conflict, three callbacks, dedup IDs, wrong agent, unavailable or ambiguous state, stop, repeat stop and post-stop denial. Provider APIs mocked.',
  );
}

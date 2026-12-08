import { openBrowserWorkspace } from '../lib/browser-workspace';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { SCENARIO_KNOWLEDGE } from '../lib/scenario-knowledge';
import { closeAllSandboxDbs, getSandboxDb } from '../lib/sandbox-db';
import { signDemoSession } from '../lib/session-auth';

async function main() {
  const originalFetch = globalThis.fetch;
  let bootstrapCalls = 0;
  globalThis.fetch = async () => {
    bootstrapCalls++;
    return Response.json({ syntheticOnly: true });
  };
  try {
    const renderRead = openBrowserWorkspace();
    const immediateVoiceStart = openBrowserWorkspace();
    assert.equal(renderRead, immediateVoiceStart);
    await Promise.all([renderRead, immediateVoiceStart]);
    assert.equal(bootstrapCalls, 1);
    await openBrowserWorkspace();
    assert.equal(bootstrapCalls, 2);
  } finally {
    globalThis.fetch = originalFetch;
  }
  const DEMO_RECRUITER_ACCESS_TOKEN = 'synthetic-test-reviewer';
  process.env.DEMO_RECRUITER_ACCESS_TOKEN = DEMO_RECRUITER_ACCESS_TOKEN;
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'screening-domain-'));
  const previousDbPath = process.env.SCENARIO_DB_PATH;
  const previousAppId = process.env.NEXT_PUBLIC_AGORA_APP_ID;
  const previousCert = process.env.NEXT_AGORA_APP_CERTIFICATE;

  process.env.SCENARIO_DB_PATH = path.join(tempDir, 'screening.sqlite');
  process.env.NEXT_PUBLIC_AGORA_APP_ID = '0123456789abcdef0123456789abcdef';
  process.env.NEXT_AGORA_APP_CERTIFICATE = 'fedcba9876543210fedcba9876543210';

  const { POST: callTool } = await import('../app/api/tools/[tool]/route');
  const { GET: getWorkspace, POST: postWorkspace } = await import(
    '../app/api/workspace/route'
  );
  const { GET: getRecruiterQueue, POST: postRecruiterQueue } = await import(
    '../app/api/recruiter/route'
  );

  try {
    const averyToken = signDemoSession({
      role: 'candidate',
      candidateId: 'cand-synthetic-avery',
      requesterId: 'cand-synthetic-avery',
      channelName: 'chan-avery',
    });
    const morganToken = signDemoSession({
      role: 'candidate',
      candidateId: 'cand-synthetic-morgan',
      requesterId: 'cand-synthetic-morgan',
      channelName: 'chan-morgan',
    });

    const firstVisit = await getWorkspace(new NextRequest('http://localhost/api/workspace'));
    assert.equal(firstVisit.status, 200);
    const { candidateId: assignedCandidate } = await firstVisit.json();
    const cookie = firstVisit.cookies.get('screening-workspace')!;
    const returning = await getWorkspace(new NextRequest('http://localhost/api/workspace', {
      headers: { cookie: `${cookie.name}=${cookie.value}` },
    }));
    assert.equal((await returning.json()).candidateId, assignedCandidate);
    const guessedId = await getWorkspace(new NextRequest(
      `http://localhost/api/workspace?candidateId=${assignedCandidate}`,
    ));
    assert.equal(guessedId.status, 403);
    // 0. Plan check against SCENARIO_KNOWLEDGE
    const planRes = await callTool(
      new NextRequest('https://tools.example.test/api/tools/get_interview_plan', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Demo-Session': averyToken,
        },
        body: JSON.stringify({
          tool_call_id: 'tc-plan',
          job_id: SCENARIO_KNOWLEDGE.jobId,
        }),
      }),
      { params: Promise.resolve({ tool: 'get_interview_plan' }) },
    );
    assert.equal(planRes.status, 200);
    const plan = await planRes.json();
    assert.equal(plan.jobId, 'support-engineer-01');
    assert.equal(plan.questionVersion, SCENARIO_KNOWLEDGE.version);
    assert.equal(plan.questions.length, 6);
    assert.equal(plan.questions[0].question, SCENARIO_KNOWLEDGE.interviewQuestions[0].question);

    // 1. Candidate 1 (cand-synthetic-avery): unconsented save fails, decline fails save/submit,
    //    then grant -> save -> withdraw purges unsent draft and leaves 0 records in SQLite.
    const unconsentedSave = await callTool(
      new NextRequest('https://tools.example.test/api/tools/save_candidate_response', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Demo-Session': averyToken,
        },
        body: JSON.stringify({
          tool_call_id: 'tc-unconsented',
          job_id: 'support-engineer-01',
          question_id: 'q1',
          status: 'answered',
          response_text: 'I handled a Sev1 API issue.',
        }),
      }),
      { params: Promise.resolve({ tool: 'save_candidate_response' }) },
    );
    assert.equal(unconsentedSave.status, 403);
    assert.equal((await unconsentedSave.json()).error, 'consent_required');

    const declineRes = await callTool(
      new NextRequest('https://tools.example.test/api/tools/record_candidate_consent', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Demo-Session': averyToken,
        },
        body: JSON.stringify({
          tool_call_id: 'tc-decline',
          job_id: 'support-engineer-01',
          decision: 'declined',
        }),
      }),
      { params: Promise.resolve({ tool: 'record_candidate_consent' }) },
    );
    assert.equal(declineRes.status, 200);
    const declineBody = await declineRes.json();
    assert.equal(declineBody.retainedRecords, 0);
    assert.equal(declineBody.consentStatus, 'declined');

    const declinedSave = await callTool(
      new NextRequest('https://tools.example.test/api/tools/save_candidate_response', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Demo-Session': averyToken,
        },
        body: JSON.stringify({
          tool_call_id: 'tc-declined-save',
          job_id: 'support-engineer-01',
          question_id: 'q1',
          status: 'answered',
          response_text: 'Should be rejected.',
        }),
      }),
      { params: Promise.resolve({ tool: 'save_candidate_response' }) },
    );
    assert.equal(declinedSave.status, 403);

    const declinedSubmit = await callTool(
      new NextRequest('https://tools.example.test/api/tools/submit_interview_packet', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Demo-Session': averyToken,
        },
        body: JSON.stringify({
          tool_call_id: 'tc-declined-submit',
          draft_id: 'ISD-NONEXISTENT',
          approved_revision: 1,
          confirmation_id: 'conf-avery-declined',
        }),
      }),
      { params: Promise.resolve({ tool: 'submit_interview_packet' }) },
    );
    assert.equal(declinedSubmit.status, 403);

    // Avery grants consent, writes a draft response, then withdraws consent.
    const averyGrantRes = await postWorkspace(
      new NextRequest('http://localhost/api/workspace', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Demo-Session': averyToken,
        },
        body: JSON.stringify({
          action: 'record_consent',
          decision: 'granted',
        }),
      }),
    );
    assert.equal(averyGrantRes.status, 200);
    const averyGrantData = await averyGrantRes.json();
    const averyDraftId = averyGrantData.draftId as string;
    assert.ok(averyDraftId.startsWith('ISD-'));

    const averyDraftSave = await postWorkspace(
      new NextRequest('http://localhost/api/workspace', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Demo-Session': averyToken,
        },
        body: JSON.stringify({
          action: 'save_response',
          questionId: 'q1',
          status: 'answered',
          responseText: 'Temporary draft before withdrawal.',
          expectedRevision: 1,
        }),
      }),
    );
    assert.equal(averyDraftSave.status, 200);
    assert.equal((await averyDraftSave.json()).draftRevision, 2);

    const withdrawRes = await callTool(
      new NextRequest('https://tools.example.test/api/tools/record_candidate_consent', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Demo-Session': averyToken,
        },
        body: JSON.stringify({
          tool_call_id: 'tc-withdraw',
          job_id: 'support-engineer-01',
          decision: 'withdrawn',
        }),
      }),
      { params: Promise.resolve({ tool: 'record_candidate_consent' }) },
    );
    assert.equal(withdrawRes.status, 200);
    const withdrawData = await withdrawRes.json();
    assert.equal(withdrawData.retainedRecords, 0);
    assert.equal(withdrawData.purged, true);

    const withdrawnSave = await callTool(
      new NextRequest('https://tools.example.test/api/tools/save_candidate_response', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Demo-Session': averyToken,
        },
        body: JSON.stringify({
          tool_call_id: 'tc-after-withdraw',
          job_id: 'support-engineer-01',
          question_id: 'q2',
          status: 'answered',
          response_text: 'Should not save after withdrawal.',
        }),
      }),
      { params: Promise.resolve({ tool: 'save_candidate_response' }) },
    );
    assert.equal(withdrawnSave.status, 403);

    const withdrawnSubmit = await callTool(
      new NextRequest('https://tools.example.test/api/tools/submit_interview_packet', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Demo-Session': averyToken,
        },
        body: JSON.stringify({
          tool_call_id: 'tc-submit-after-withdraw',
          draft_id: averyDraftId,
          approved_revision: 2,
          confirmation_id: 'conf-avery-withdraw',
        }),
      }),
      { params: Promise.resolve({ tool: 'submit_interview_packet' }) },
    );
    assert.equal(withdrawnSubmit.status, 403);

    const db = getSandboxDb();
    assert.equal(
      (
        db
          .prepare('SELECT COUNT(*) as c FROM interview_drafts WHERE candidate_id = ?')
          .get('cand-synthetic-avery') as { c: number }
      ).c,
      0,
      'Withdrawing consent must leave 0 interview_drafts for cand-synthetic-avery',
    );
    assert.equal(
      (
        db
          .prepare('SELECT COUNT(*) as c FROM draft_responses WHERE candidate_id = ?')
          .get('cand-synthetic-avery') as { c: number }
      ).c,
      0,
      'Withdrawing consent must leave 0 draft_responses for cand-synthetic-avery',
    );
    assert.equal(
      (
        db
          .prepare('SELECT COUNT(*) as c FROM recruiter_packets WHERE candidate_id = ?')
          .get('cand-synthetic-avery') as { c: number }
      ).c,
      0,
      'Declined/withdrawn candidate must have 0 recruiter_packets',
    );

    // 2. Anti-bias payload validation: reject scoring, ratings, hiring decisions, and protected traits
    const morganGrantRes = await callTool(
      new NextRequest('https://tools.example.test/api/tools/record_candidate_consent', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Demo-Session': morganToken,
        },
        body: JSON.stringify({
          tool_call_id: 'tc-morgan-grant',
          job_id: 'support-engineer-01',
          decision: 'granted',
        }),
      }),
      { params: Promise.resolve({ tool: 'record_candidate_consent' }) },
    );
    assert.equal(morganGrantRes.status, 200);
    const morganGrant = await morganGrantRes.json();
    const morganDraftId = morganGrant.draftId as string;
    assert.equal(morganGrant.draftRevision, 1);

    for (const prohibitedPayload of [
      { score: 92 },
      { suitabilityScore: 0.9 },
      { hiringDecision: 'advance' },
      { age: 31 },
      { gender: 'unspecified' },
    ]) {
      const biasRes = await postWorkspace(
        new NextRequest('http://localhost/api/workspace', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Demo-Session': morganToken,
          },
          body: JSON.stringify({
            action: 'save_response',
            questionId: 'q1',
            status: 'answered',
            responseText: 'I traced request IDs in logs.',
            ...prohibitedPayload,
          }),
        }),
      );
      assert.equal(biasRes.status, 400);
      assert.equal((await biasRes.json()).error, 'prohibited_screening_field');
    }

    // 3. Candidate 2 (cand-synthetic-morgan): save answers + 1 skipped, edit earlier response,
    //    verify stale revision rejection, submit approved revision, and replay idempotently.
    const responsesToSave: Array<{
      questionId: string;
      status: 'answered' | 'skipped';
      responseText: string;
    }> = [
      {
        questionId: 'q1',
        status: 'answered',
        responseText: 'Initial draft: I helped investigate a webhook outage.',
      },
      {
        questionId: 'q2',
        status: 'answered',
        responseText: 'Checked 500 correlation IDs and rolled back bad header parsing.',
      },
      {
        questionId: 'q3',
        status: 'answered',
        responseText: 'Compared curl TLS handshake and DNS lookups across customer VPC.',
      },
      {
        questionId: 'q4',
        status: 'skipped',
        responseText: '',
      },
      {
        questionId: 'q5',
        status: 'answered',
        responseText: 'Confirmed active mitigation and committed a 30-minute follow-up update.',
      },
      {
        questionId: 'q6',
        status: 'answered',
        responseText: 'Verified customer traffic stability and filed a postmortem issue.',
      },
    ];

    let currentRevision = 1;
    for (const entry of responsesToSave) {
      const saveRes = await postWorkspace(
        new NextRequest('http://localhost/api/workspace', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Demo-Session': morganToken,
          },
          body: JSON.stringify({
            action: 'save_response',
            questionId: entry.questionId,
            status: entry.status,
            responseText: entry.responseText,
            expectedRevision: currentRevision,
          }),
        }),
      );
      assert.equal(saveRes.status, 200);
      const saveBody = await saveRes.json();
      currentRevision += 1;
      assert.equal(saveBody.draftRevision, currentRevision);
    }

    // Edit q1 after initial save (simulates candidate reviewing and refining answer before submit)
    const editedQ1Text =
      'Edited final answer: I owned incident triage, isolated failing webhook retries via correlation logs, and verified recovery with synthetic health probes.';
    const editRes = await callTool(
      new NextRequest('https://tools.example.test/api/tools/save_candidate_response', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Demo-Session': morganToken,
        },
        body: JSON.stringify({
          tool_call_id: 'tc-morgan-edit-q1',
          job_id: 'support-engineer-01',
          question_id: 'q1',
          status: 'answered',
          response_text: editedQ1Text,
          expected_revision: currentRevision,
        }),
      }),
      { params: Promise.resolve({ tool: 'save_candidate_response' }) },
    );
    assert.equal(editRes.status, 200);
    const editBody = await editRes.json();
    const staleRevision = currentRevision;
    currentRevision = editBody.draftRevision as number;
    assert.equal(currentRevision, staleRevision + 1);

    // Stale revision submission must be rejected (409)
    const staleSubmitRes = await callTool(
      new NextRequest('https://tools.example.test/api/tools/submit_interview_packet', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Demo-Session': morganToken,
        },
        body: JSON.stringify({
          tool_call_id: 'tc-morgan-stale-submit',
          draft_id: morganDraftId,
          approved_revision: staleRevision,
          confirmation_id: 'conf-morgan-final',
        }),
      }),
      { params: Promise.resolve({ tool: 'submit_interview_packet' }) },
    );
    assert.equal(staleSubmitRes.status, 409);
    assert.equal((await staleSubmitRes.json()).error, 'stale_revision');

    // Approve & submit current revision
    const submitRes = await callTool(
      new NextRequest('https://tools.example.test/api/tools/submit_interview_packet', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Demo-Session': morganToken,
        },
        body: JSON.stringify({
          tool_call_id: 'tc-morgan-submit',
          draft_id: morganDraftId,
          approved_revision: currentRevision,
          confirmation_id: 'conf-morgan-final',
        }),
      }),
      { params: Promise.resolve({ tool: 'submit_interview_packet' }) },
    );
    assert.equal(submitRes.status, 200);
    const submitReceipt = await submitRes.json();
    assert.ok(String(submitReceipt.packetId).startsWith('PKT-'));
    assert.equal(submitReceipt.questionVersion, SCENARIO_KNOWLEDGE.version);
    assert.equal(submitReceipt.reviewStatus, 'pending_human_review');
    assert.equal(submitReceipt.idempotentReplay, false);
    assert.equal('score' in submitReceipt, false);

    // Idempotent replay of the exact same confirmationId must return existing receipt without duplicating
    const replayRes = await postWorkspace(
      new NextRequest('http://localhost/api/workspace', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Demo-Session': morganToken,
        },
        body: JSON.stringify({
          action: 'submit_packet',
          draftId: morganDraftId,
          approvedRevision: currentRevision,
          confirmationId: 'conf-morgan-final',
        }),
      }),
    );
    assert.equal(replayRes.status, 200);
    const replayData = await replayRes.json();
    assert.equal(replayData.packetId, submitReceipt.packetId);
    assert.equal(replayData.idempotentReplay, true);

    const independentRetry = await postWorkspace(new NextRequest('http://localhost/api/workspace', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Demo-Session': morganToken },
      body: JSON.stringify({ action: 'submit_packet', draftId: morganDraftId, approvedRevision: currentRevision, confirmationId: 'second-confirmation-same-revision' }),
    }));
    assert.equal(independentRetry.status, 200);
    assert.equal((await independentRetry.json()).packetId, submitReceipt.packetId);

    assert.equal(
      (
        db
          .prepare('SELECT COUNT(*) as c FROM recruiter_packets')
          .get() as { c: number }
      ).c,
      1,
      'Idempotent replay must leave exactly 1 packet in recruiter_packets',
    );

    // 4. Access control verification (403 boundaries & read-only recruiter view)
    // 4a. Avery cannot read Morgan's workspace or Morgan's packet or recruiter queue via /api/workspace
    const crossWorkspaceRes = await getWorkspace(
      new NextRequest(
        'http://localhost/api/workspace?candidateId=cand-synthetic-morgan',
        { headers: { 'X-Demo-Session': averyToken } },
      ),
    );
    assert.equal(crossWorkspaceRes.status, 403);

    const crossPacketRes = await getWorkspace(
      new NextRequest(
        `http://localhost/api/workspace?packetId=${encodeURIComponent(submitReceipt.packetId)}`,
        { headers: { 'X-Demo-Session': averyToken } },
      ),
    );
    assert.equal(crossPacketRes.status, 403);

    const queueLeakRes = await getWorkspace(
      new NextRequest(
        'http://localhost/api/workspace?candidateId=cand-synthetic-avery&includeRecruiterQueue=true',
        { headers: { 'X-Demo-Session': averyToken } },
      ),
    );
    assert.equal(queueLeakRes.status, 403);

    // 4b. Avery cannot submit Morgan's draft or spoof candidate_id in a tool call
    const crossDraftSubmit = await callTool(
      new NextRequest('https://tools.example.test/api/tools/submit_interview_packet', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Demo-Session': averyToken,
        },
        body: JSON.stringify({
          tool_call_id: 'tc-cross-draft',
          draft_id: morganDraftId,
          approved_revision: currentRevision,
          confirmation_id: 'conf-hijack',
        }),
      }),
      { params: Promise.resolve({ tool: 'submit_interview_packet' }) },
    );
    assert.equal(crossDraftSubmit.status, 403);

    const spoofCandidateTool = await callTool(
      new NextRequest('https://tools.example.test/api/tools/save_candidate_response', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Demo-Session': averyToken,
        },
        body: JSON.stringify({
          tool_call_id: 'tc-spoof',
          candidate_id: 'cand-synthetic-morgan',
          job_id: 'support-engineer-01',
          question_id: 'q1',
          status: 'answered',
          response_text: 'Spoof attempt',
        }),
      }),
      { params: Promise.resolve({ tool: 'save_candidate_response' }) },
    );
    assert.equal(spoofCandidateTool.status, 403);

    // 4c. Avery (candidate session/header) cannot access /api/recruiter -> 403
    const candidateSessionOnRecruiter = await getRecruiterQueue(
      new NextRequest('http://localhost/api/recruiter', {
        headers: {
          'X-Demo-Session': averyToken,
          'X-Recruiter-Token': DEMO_RECRUITER_ACCESS_TOKEN,
        },
      }),
    );
    assert.equal(candidateSessionOnRecruiter.status, 403);

    const candidateHeaderOnRecruiter = await getRecruiterQueue(
      new NextRequest('http://localhost/api/recruiter', {
        headers: {
          'X-Candidate-Id': 'cand-synthetic-avery',
        },
      }),
    );
    assert.equal(candidateHeaderOnRecruiter.status, 403);

    const badTokenOnRecruiter = await getRecruiterQueue(
      new NextRequest('http://localhost/api/recruiter', {
        headers: {
          'X-Viewer-Role': 'recruiter',
          'X-Recruiter-Token': 'wrong-token',
        },
      }),
    );
    assert.equal(badTokenOnRecruiter.status, 403);

    const mutateRecruiterQueue = await postRecruiterQueue();
    assert.equal(mutateRecruiterQueue.status, 405);

    // 4d. Authorized recruiter reads submitted packet in read-only format
    const validRecruiterRes = await getRecruiterQueue(
      new NextRequest('http://localhost/api/recruiter', {
        headers: {
          'X-Viewer-Role': 'recruiter',
          'X-Recruiter-Token': DEMO_RECRUITER_ACCESS_TOKEN,
        },
      }),
    );
    assert.equal(validRecruiterRes.status, 200);
    assert.match(validRecruiterRes.headers.get('cache-control') ?? '', /no-store/);
    const queue = await validRecruiterRes.json();
    assert.equal(queue.readOnly, true);
    assert.equal(queue.viewerRole, 'recruiter');
    assert.equal(queue.packets.length, 1);
    const packet = queue.packets[0];
    assert.equal(packet.packetId, submitReceipt.packetId);
    assert.equal(packet.syntheticCandidateLabel, 'Morgan (synthetic)');
    assert.equal(packet.questionVersion, SCENARIO_KNOWLEDGE.version);
    assert.equal(packet.reviewStatus, 'pending_human_review');
    assert.equal('score' in packet, false);
    assert.equal('suitabilityScore' in packet, false);
    assert.equal(packet.answers[0].questionId, 'q1');
    assert.equal(packet.answers[0].status, 'answered');
    assert.equal(packet.answers[0].responseText, editedQ1Text);
    assert.equal(packet.answers[3].questionId, 'q4');
    assert.equal(packet.answers[3].status, 'skipped');
    assert.equal(packet.answers[3].responseText, '');

    console.log('Domain verification passed: consent gate, revision approval, idempotency, anti-bias & 403 RBAC.');
  } finally {
    closeAllSandboxDbs();
    fs.rmSync(tempDir, { recursive: true, force: true });
    if (previousDbPath === undefined) delete process.env.SCENARIO_DB_PATH;
    else process.env.SCENARIO_DB_PATH = previousDbPath;
    if (previousAppId === undefined) delete process.env.NEXT_PUBLIC_AGORA_APP_ID;
    else process.env.NEXT_PUBLIC_AGORA_APP_ID = previousAppId;
    if (previousCert === undefined) delete process.env.NEXT_AGORA_APP_CERTIFICATE;
    else process.env.NEXT_AGORA_APP_CERTIFICATE = previousCert;
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

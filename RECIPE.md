# Agora Recruitment Screening Assistant Demo

## 1. Overview

Practice a ten-minute first-round voice interview for a [public Agora opening](https://ats.rippling.com/agora/jobs). Use fictional experience or review your own anonymized details. This demo never scores candidates, applies, schedules, or submits notes to a recruiter.

## 2. Try the Demo

Open the [local page](README.md#run-it), choose a role and check the sample. Confirm your details and agree to voice processing. Choose **Start screening interview** and grant microphone access. Try “I introduced a setup guide for six pilot teams.” Then ask “Which responsibilities in the posting relate to my example?” Skip a question, request notes and correct a detail before confirming and downloading.

## 3. Architecture & Tech Stack

Next.js 16 and React 19 use the adopted UIkit, Agora RTC, RTM and Agents SDK. Deepgram, OpenAI and MiniMax provide the default managed pipeline. A read-only public adapter, isolated PDFium worker and signed capabilities support transient state without Redis or a database.

## 4. Prerequisites & Configuration

From a parent directory, sign in with the Agora CLI and run `agora init my-app --recipe agora-recruitment-screening-assistant-demo`, then `cd my-app`. Use `--project <project-id>` to select an existing project. Keep the generated `.env.local` and complete the configuration below.

Use Node.js 24 and pnpm 9.15.9. Copy env.local.example to .env.local only when absent. Configure NEXT_PUBLIC_AGORA_APP_ID for build/runtime and NEXT_AGORA_APP_CERTIFICATE on the server. The Agora project needs RTC, Signaling and Conversational AI. Vercel uses signed scopes and live Agora channel status across instances. Enable Agent list queries. PDFs run in server-side WebAssembly sandboxes (4.5 MB on Vercel, 5 MB when self-hosted). Self-hosting adds macOS sandbox-exec or a Linux seccomp launcher built with cc and Linux headers. Optional INTERVIEW_TOOL_ORIGIN, AGORA_CUSTOMER_ID and AGORA_CUSTOMER_SECRET enable RTM callbacks. Keep these settings server-only. See [configuration](README.md#run-locally).

## 5. Quick Start

~~~bash
pnpm install --frozen-lockfile
pnpm run doctor
pnpm run dev
~~~

Open the local URL printed in the terminal.

The ten-minute interview shows a final-minute reminder. With 30 seconds left the interviewer is asked to wrap up without new questions. Review and download notes after the stop.

The page loads public Agora roles from Rippling. Select a fictional profile to try the interview without uploading a document. Review the details and consent before starting voice. No application is sent to Rippling.

## 6. How It Works

Review skipped interview questions separately from the candidate's unresolved role questions. If the interviewer is interrupted before a complete question appears, Skip moves on without saving a fragment. Check whole-turn quotations before confirming.

The server validates pasted text or text PDFs, checks edits and issues an expiring review. Only a confirmed revision and the selected job version enter the Agent context. Ask one question at a time and follow the candidate’s actual statements. Agent tools can show topics and a factual draft or request stop. Request re-delivery during the call. Completed turns provide a local draft even without callbacks. Review linked skipped questions, source turns and published compensation by location. Sync topic requests refreshed progress and notes after missed updates. During the call, **Confirm and end interview** confirms the notes and stops the session. If the call has already ended, compare the draft with the transcript and choose **Confirm notes**. On mobile, open **Review interview notes** below the transcript. Download before clearing or reloading. Provider retention is separate.

## 7. Customize for Your Business

Edit lib/agent-config.ts and lib/scenario-knowledge.ts for the interview flow. Keep the data boundary, permissions and [architecture](ARCHITECTURE.md) intact. Only public job data is cached. There is no private ATS connection.

## 8. Deployment & Validation

See [deployment instructions](README.md#deployment). Run pnpm run verify and optionally pnpm run verify:docker. For local Chrome regression use node scripts/browser-interview.mjs with the development server running. Check actual speech, hosted callbacks and RTM receipt separately using fictional data only.

## Usage FAQ

FAQ, Inspector and Build open on request. For scans, encrypted documents, unsupported actions or uncertain visibility, paste work details or use Sample. The official posting link opens independently.

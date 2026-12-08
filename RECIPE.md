# Agora Recruitment Screening Assistant Demo

## 1. Overview

Each browser receives a signed synthetic applicant session. Candidates consent, skip or edit versioned questions, review a draft and submit it once to the human-review sandbox queue. Recruiters enter the separately provisioned server credential `DEMO_RECRUITER_ACCESS_TOKEN` for read-only access. Use fictional evidence. Production ATS integration and recruiter validation are pending.

## 2. Try the Demo

Run the app using [local setup](README.md#run-it). Choose `Start screening interview`, allow microphone access and try:

- I am ready to discuss my support engineering experience.
- Please summarize the examples I shared before we finish.

Use the workspace to review the sandbox result after the call.

## 3. Architecture & Tech Stack

The browser uses RTC for audio and RTM for session events. Next.js hosts the authenticated sandbox routes.

Next.js 16, React 19, TypeScript, agora-agents, Agora RTC/RTM and the adopted agent-ui components provide the existing voice lifecycle.

## 4. Prerequisites & Configuration

Use Node.js 24, pnpm 9.15.9 and an Agora project with RTC, Signaling and Conversational AI. Configure `env.local.example` in `.env.local`.

| Variable | Required | Exposure |
| --- | --- | --- |
| `NEXT_PUBLIC_AGORA_APP_ID` | Yes | Public; build and runtime |
| `NEXT_AGORA_APP_CERTIFICATE` | Yes | Server runtime only |

SQLite requires a writable persistent volume for durable records (`SCENARIO_DB_PATH`). Use a single Node.js 24 instance. Set `SCENARIO_TOOL_BASE_URL` to the trusted HTTPS origin for hosted voice callbacks. Local HTTP supports the manual workspace and a conversation-only voice fallback.

## 5. Quick Start

~~~bash
pnpm install --frozen-lockfile
pnpm run doctor
pnpm run dev
~~~

Create .env.local from env.local.example only when absent, fill the two required values, and open http://localhost:3000. Keep existing credentials when reusing a checkout.

## 6. How It Works

The start action requests an RTC/RTM token and starts the managed agent. HTTPS tools share the scoped workspace state.

See [current capabilities](README.md#what-you-can-do) for the conversation boundary and [verification guidance](AGENTS.md#verification-and-maintenance) for checks.

Each session ends automatically after 10 minutes; choose Start again to continue.

## 7. Customize for Your Business

Edit lib/agent-config.ts for the role, workflow, greeting and static public reference material. Edit lib/presentation.ts for the scenario entry and visible identity. Keep lib/runtime-profile.ts aligned with the invite route. The SQLite adapter supports synthetic records.

## 8. Deployment & Validation

Follow [deployment instructions](README.md#deployment). Run pnpm run verify; run pnpm run verify:docker separately when checking the container. Supply the public App ID at build and runtime and keep the App Certificate server-only.

Mocked startup and build checks do not establish real speech quality or hosted connectivity. Verify actual two-way speech, transcript, interruptions, error handling and clean stop with real project credentials.

## Usage FAQ

Choose FAQ in the header to read scenario-specific usage answers in a right-side drawer. It is available before starting a conversation and does not start a session.

# Agora Recruitment Screening Assistant Demo

[English](README.md) | [简体中文](README.zh-CN.md) | [日本語](README.ja.md)

> **Conversational AI v3:** this branch uses the Agora Conversational AI v3 API through `agora-agents` 3. The previous v2 Engine version stays on the [`v2` branch](https://github.com/AgoraIO-Community/agora-recruitment-screening-assistant-demo/tree/v2).

Practice a browser voice interview with an Agora job posting and a fictional or candidate-reviewed profile. The public demo and published creator may differ from this checkout.

**[Try the live demo →](https://agora-recruitment-screening-assista.vercel.app/?utm_source=github&utm_medium=referral&utm_campaign=recipes_top10&utm_content=readme_live_demo_v1)**

**[Explore more voice AI demos on Agora Recipes →](https://recipes.agora.io/topics/popular-use-cases?utm_source=github&utm_medium=referral&utm_campaign=recipes_top10&utm_content=readme_topics_v1#recipes)**

[![Agora](https://img.shields.io/badge/Voice_AI-Agora-099DFD)](https://www.agora.io/en/products/conversational-ai-engine/)
[![Next.js](https://img.shields.io/badge/Next.js-black?logo=nextdotjs&logoColor=white)](https://nextjs.org/docs)
[![MIT License](https://img.shields.io/badge/License-MIT-green)](LICENSE)

[Features](#features) · [Tech stack](#tech-stack) · [Run locally](#run-locally) · [Deploy to Vercel](#deploy-to-vercel) · [How it works](#how-it-works) · [Customize](#customize) · [FAQ](#faq) · [More](#more)

<!-- Recipes URL: add the published Agora Recipes page URL here. -->
<!-- Video placement: add a linked cover image here once the actual demo video is ready. Show a candidate describing an incident, answering an evidence-based follow-up, and asking for a neutral interview recap. Use a descriptive alt and public video URL. Verify playback or fallback links on GitHub and Recipes. -->

<a id="what-you-can-do"></a>

## Features

- Choose a role from the [public Rippling board](https://ats.rippling.com/agora/jobs). Check the source and fetch time. Refresh stale content before starting.
- Review a fictional profile, paste anonymized experience or upload a text PDF including a LinkedIn export. Correct and recheck the extracted fields.
- Discuss your own examples, skip or repeat questions, ask about posted responsibilities and stop at any time.
- Review factual notes and unanswered topics, correct them, confirm and download a local JSON copy. No hiring decisions, scoring, submissions or candidate database.
- **Voice and transcript:** answer aloud and review the recognized exchange in text.
- **Feedback:** after a call, tell us how it went and what you want to build. If the demo is not your use case, choose **Don't see your use case?** under the start button. For a self-hosted demo, configure delivery in `lib/submit-feedback.ts` to collect responses.

## Tech Stack

- **Frontend:** Next.js, React, TypeScript.
- **Voice AI:** Agora Conversational AI, Agents SDK, RTC and RTM.
- **Models:** Deepgram STT, OpenAI LLM, MiniMax TTS.

<a id="quick-start"></a>
<a id="run-it"></a>
<a id="try-it"></a>
<a id="conversation"></a>

## Getting Started

### Create with npm

Use Node.js 24 to create a complete editable project:

```bash
npx agora-recruitment-screening-assistant-demo@latest my-app
cd my-app
```

Then follow the installation and configuration steps below. The destination must be new or empty; the creator does not install dependencies or configure credentials. `@latest` uses the latest published version, which may differ from this repository. Maintainers: see [npm releases and Vercel automation](https://github.com/AgoraIO-Community/agora-recruitment-screening-assistant-demo/blob/main/docs/npm-release.md).

### Run Locally

From a parent directory, sign in with the Agora CLI and run `agora init my-app --recipe agora-recruitment-screening-assistant-demo`, then `cd my-app`. Use `--project <project-id>` to select an existing project. Keep the generated `.env.local` and complete the configuration below.

You need Node.js 24, pnpm 9.15.9, and an [Agora project](https://console.agora.io/) with Conversational AI and Signaling enabled.

**1. Install and configure**

If you skipped the CLI, clone this repository and open a terminal in its directory.

```bash
pnpm install --frozen-lockfile

if [ ! -f .env.local ]; then
  cp env.local.example .env.local
fi
```

The first local install records its start time in `.agora-demo-install-time`. pnpm writes it before dependency resolution. With `npm install`, the install script reads the npm process start time when available. Reinstalling preserves the original value.

Create or select a project in [Agora Console](https://console.agora.io/). Open **Manage credentials** and copy its **App ID** and **Primary certificate** into `.env.local` ([instructions](https://docs.agora.io/en/introduction/console-setup)):

```dotenv
NEXT_PUBLIC_AGORA_APP_ID=your_agora_app_id
NEXT_AGORA_APP_CERTIFICATE=your_agora_app_certificate
INTERVIEW_TOOL_ORIGIN=
AGORA_CUSTOMER_ID=
AGORA_CUSTOMER_SECRET=
INTERVIEW_SIGNING_SECRET=
```

You don’t need separate API keys for the default speech and language models. Put the App Certificate in `.env.local` and never expose it in browser code.

See [env.local.example](env.local.example) for the configuration template.

**2. Start the app**

```bash
pnpm run doctor
pnpm run dev --port 3212
```

The first two values enable voice. Enable Signaling as well as Conversational AI. For Agent-driven topics, notes and voice stop requests, set the three server-only callback values. Use a public HTTPS origin such as `https://interview.example.com` without a trailing slash and Agora REST Customer ID and Secret. The Agent must be able to reach `/api/interview-tool`. Localhost alone cannot receive hosted callbacks. With these settings absent, use a spoken recap, automatic local transcript draft and the end button. Optional `INTERVIEW_SIGNING_SECRET` should be a shared high-entropy secret of at least 32 bytes. The default derives signing from the server certificate. Never put server secrets in public variables.

Open http://localhost:3212, check the posting and candidate details, confirm your review and consent, then choose **Start screening interview** and allow the microphone.

Each session ends automatically after 10 minutes; choose Start again to continue.

Recruiter follow-up covers only role questions you asked that still need an answer. **Skip** moves on immediately. The draft records a skip only when the current interviewer turn is a complete question. Check the notes before confirming, especially after an interruption. A mixed turn can include a topic change alongside an example because evidence preserves the full quote.

Published pay is shown by location when provided. Check extracted lines and omission counts after intake. Simple web and email link annotations are stripped without visiting their targets. A skipped question can be linked to a later answer or reopened. The browser uses whole candidate turns for draft evidence, labels your edits and requests a new draft with two minutes left. **Sync topic** requests current progress and notes after missing messages.

Vercel runs intake, invite, tools and stop on independent Node 24 functions. Keep the signing key or App Certificate consistent across instances. The project must permit Agora Agent list queries by channel. A callback requires one running Agent. The browser ignores duplicate operation IDs. PDF parsing stays on the server in WebAssembly sandboxes. Self-hosted deployments also use macOS sandbox-exec or Linux seccomp with a C compiler and headers at install time. If processing fails, paste work experience or use Sample.

<a id="deployment"></a>

### Deploy to Vercel

[![Import into Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2FAgoraIO-Community%2Fagora-recruitment-screening-assistant-demo&env=NEXT_PUBLIC_AGORA_APP_ID%2CNEXT_AGORA_APP_CERTIFICATE&envDescription=Agora%20App%20ID%20and%20App%20Certificate%20from%20Agora%20Console.%20Enable%20Conversational%20AI%20for%20the%20project.&envLink=https%3A%2F%2Fdocs.agora.io%2Fen%2Fintroduction%2Fconsole-setup&project-name=agora-recruitment-screening-assistant-demo&repository-name=agora-recruitment-screening-assistant-demo)

1. Click the button to clone this repository into your Git account and import it into Vercel.
2. Select **Next.js** and Node.js 24.
3. Add `NEXT_PUBLIC_AGORA_APP_ID` and `NEXT_AGORA_APP_CERTIFICATE` under **Environment Variables**, then deploy.

The maintained Community demo uses GitHub Actions for production deployment after verification. README/documentation-only updates do not deploy; application, asset, dependency and build configuration changes on `main` do. See [maintainer deployment setup](https://github.com/AgoraIO-Community/agora-recruitment-screening-assistant-demo/blob/main/docs/npm-release.md#production-website-deployment-with-github-actions) for credentials, path filters and manual deployment. The production workflow runs only in the Community repository.

## How It Works


1. Only public job data enters a five-minute process cache. A closed or changed posting requires a new selection or review. A running interview uses its original version.
2. The server processes documents in a disposable worker. The browser keeps the profile in memory. Review expires after 15 minutes. Only approved fields and job facts are shared with Agora and the configured model services at startup. Audio and transcripts are processed by providers with their own retention policies.
3. Speak in English. Try “I helped six customer teams get started.” Ask about a requirement. Missing details go to a recruiter for clarification by you. The demo sends no messages.
4. Choose **Request notes** for delivery or re-delivery during the call. After the call, scroll the transcript and notes side by side on desktop. On mobile, expand **Review interview notes** below the transcript. Choose **Confirm notes** to enable the local download. Reload or clear removes them. Downloads are separate.

[ARCHITECTURE.md](ARCHITECTURE.md) · [RECIPE.md](RECIPE.md)

<a id="faq-and-limitations"></a>

## FAQ

### Which files work?

Use a text PDF up to 4.5 MB on Vercel or 5 MB when self-hosted, 10 pages and 30,000 characters. A [LinkedIn desktop export](https://www.linkedin.com/help/linkedin/answer/a541960/) can work if it passes the same checks. Scans, encrypted PDFs, unsupported actions, unsupported layouts and suspected instructions can be rejected. Paste visible experience or choose Sample. No URL scraping, OCR or DOCX. A rejection says nothing about candidate suitability.

### Why is a feature unavailable?

Check the posting, approval, microphone, HTTPS or localhost, project access and `pnpm run doctor`. Public board availability can change. Use a Node.js runtime with child processes and WASM. Hosting request limits may be lower. Inspector can export separate session evidence with captions. Keep all exports private.

<a id="customize"></a>

### Customize and test

Edit `lib/agent-config.ts` for questions and `lib/presentation.ts` for UI copy. Keep permission checks on the server. Run `pnpm run verify` and, separately, `pnpm run verify:docker`. With Chrome installed, run `node scripts/browser-interview.mjs` against the local development server. The browser test uses public roles, fictional profiles and simulated SDKs. Verify real voice and callbacks separately.

## License and Attribution

Licensed under the [MIT License](LICENSE). Retain the [third-party notices](THIRD_PARTY_NOTICES.md).

## More

- **[Recipes](https://recipes.agora.io/):** Explore more Agora demos and integrations.
- **[Docs](https://docs.agora.io/en/ai):** Learn how to build and extend voice agents.
- **[Console](https://console.agora.io/):** Create projects and manage credentials and usage.

## Embedded preview

Serve the parent page and demo over HTTPS. Delegate microphone access with `allow="microphone"` on the iframe and permit the demo origin in the parent Permissions Policy. Allow a user gesture before voice starts. End voice before closing the preview. Navigation also requests a best-effort agent stop. If microphone access is blocked, open the demo in a new tab. Browser storage may be partitioned by the embedding site.

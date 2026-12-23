# Agora 採用スクリーニングアシスタント デモ

[English](README.md) | [简体中文](README.zh-CN.md) | [日本語](README.ja.md)

> **Conversational AI v3：** このブランチは `agora-agents` 3 を通じて Agora Conversational AI v3 API を使用します。以前の v2 Engine 版は [`v2` ブランチ](https://github.com/AgoraIO-Community/agora-recruitment-screening-assistant-demo/tree/v2) に残しています。

この文書のみを日本語に翻訳しています。アプリの画面と音声会話は英語です。以下の発話例は英語で話してください。日本語訳は意味を確認するためのものです。

Agora の公開求人と架空のサンプルまたは本人が確認したプロフィールで、ブラウザーから一次音声面接を練習できます。公開デモや配布版はこのコードと異なる場合があります。

**[デモを試す →](https://agora-recruitment-screening-assista.vercel.app/?utm_source=github&utm_medium=referral&utm_campaign=recipes_top10&utm_content=readme_live_demo_v1)**

**[Agora Recipes で音声 AI デモをもっと探す →](https://recipes.agora.io/topics/popular-use-cases?utm_source=github&utm_medium=referral&utm_campaign=recipes_top10&utm_content=readme_topics_v1#recipes)**

[![Agora](https://img.shields.io/badge/Voice_AI-Agora-099DFD)](https://www.agora.io/en/products/conversational-ai-engine/)
[![Next.js](https://img.shields.io/badge/Next.js-black?logo=nextdotjs&logoColor=white)](https://nextjs.org/docs)
[![MIT License](https://img.shields.io/badge/License-MIT-green)](LICENSE)

[機能](#features) · [技術構成](#tech-stack) · [ローカル実行](#run-locally) · [Vercel へのデプロイ](#deploy-to-vercel) · [使い方](#how-it-works) · [カスタマイズ](#customize) · [よくある質問](#faq) · [関連リンク](#more)

<a id="what-you-can-do"></a>

<a id="features"></a>

## 機能

- [Rippling の公開求人](https://ats.rippling.com/agora/jobs) から職種を選び、出典と取得時刻を確認します。古い場合は更新してください。
- 架空の例、匿名化した経歴の貼り付け、テキスト PDF（LinkedIn のエクスポートを含む）に対応します。抽出内容は修正して再確認できます。
- 自分の事例を話し、質問のスキップ、聞き直し、求人に関する質問、終了ができます。
- 事実と未回答の項目を確認し、修正後に JSON を端末へ保存できます。採点、採用判断、応募、候補者データベースはありません。
- **音声と文字起こし：** 声で回答し、認識された会話を確認できます。
- **フィードバック：** 通話後に使い心地と作りたいものを伝えられます。用途が合わない場合は、開始ボタンの下の **Don't see your use case?** を選びます。セルフホストの場合は、`lib/submit-feedback.ts` で送信先を設定すると回答を収集できます。

<a id="tech-stack"></a>

## 技術構成

- **フロントエンド：**  Next.js、React、TypeScript。
- **音声 AI：**  Agora Conversational AI、Agents SDK、RTC、RTM。
- **モデル：**  Deepgram STT、OpenAI LLM、MiniMax TTS。

<a id="quick-start"></a>

<a id="run-it"></a>

<a id="try-it"></a>

<a id="conversation"></a>

## はじめに

<a id="run-locally"></a>

### npm でプロジェクトを作成

Node.js 24 で編集可能なプロジェクト全体を作成します。

```bash
npx agora-recruitment-screening-assistant-demo@latest my-app
cd my-app
```

続いて、以下の手順で依存関係と認証情報を設定してください。作成先は存在しないか、空のディレクトリである必要があります。生成ツールは依存関係のインストールや認証情報の設定を行いません。`@latest` は npm の最新公開版を使用するため、リポジトリと異なる場合があります。メンテナー向けの説明は [npm リリースと Vercel 自動化（英語）](https://github.com/AgoraIO-Community/agora-recruitment-screening-assistant-demo/blob/main/docs/npm-release.md) を参照してください。

### ローカル実行

Node.js 24、pnpm 9.15.9、Conversational AI を有効にした [Agora プロジェクト](https://console.agora.io/)が必要です。

**1. インストールと設定**

このリポジトリをクローンまたはダウンロードし、そのディレクトリでターミナルを開きます。

```bash
pnpm install --frozen-lockfile

if [ ! -f .env.local ]; then
  cp env.local.example .env.local
fi
```

[Agora Console](https://console.agora.io/) でプロジェクトを作成または選択します。**Manage credentials** を開き、**App ID** と **Primary certificate** を `.env.local` にコピーします（[手順](https://docs.agora.io/en/introduction/console-setup)）。

```dotenv
NEXT_PUBLIC_AGORA_APP_ID=your_agora_app_id
NEXT_AGORA_APP_CERTIFICATE=your_agora_app_certificate
INTERVIEW_TOOL_ORIGIN=
AGORA_CUSTOMER_ID=
AGORA_CUSTOMER_SECRET=
INTERVIEW_SIGNING_SECRET=
```

デフォルトの音声・言語モデルには別途 API キーは不要です。App Certificate はサーバー専用です。`.env.local` に保存し、ブラウザーのコードに公開しないでください。設定例は [env.local.example](env.local.example) を参照してください。

**2. アプリを起動**

```bash
pnpm run doctor
pnpm run dev --port 3212
```

音声には最初の 2 項目と Conversational AI、Signaling が必要です。話題の進捗、要約、音声での終了要求には、サーバー側で `INTERVIEW_TOOL_ORIGIN`（末尾のスラッシュを除いた公開 HTTPS オリジン）、Agora REST の `AGORA_CUSTOMER_ID` と `AGORA_CUSTOMER_SECRET` を設定します。エージェントから `/api/interview-tool` に接続できる必要があります。localhost だけではコールバックを受信できません。未設定時は口頭の要約、文字起こしから自動生成されるローカルの下書き、終了ボタンを使います。任意の `INTERVIEW_SIGNING_SECRET` は 32 バイト以上のランダムな共有鍵を推奨します。既定ではサーバー証明書から署名を生成します。秘密情報を公開しないでください。

http://localhost:3212 で求人と経歴を確認し、本人確認と同意のチェックを入れ、**Start screening interview** を選びマイクを許可します。

各セッションは10分後に自動終了します。続けるには Start again を選択してください。

採用担当者への確認事項には、自分が尋ねた求人に関する質問のうち、まだ回答を得ていないものだけが含まれます。**Skip** を押すと次に進みます。面接官の直前の質問が完結している場合にのみ、下書きにスキップした質問が記録されます。特に面接官の発言を遮った場合は、確定前に内容を確認してください。発言を全文引用するため、経験の例に話題の変更を求める言葉が含まれる場合があります。

公開給与を勤務地別に表示します。抽出元の行と除外件数を確認できます。通常の Web とメールのリンク注釈は宛先にアクセスせずに削除します。スキップした質問は後から回答に関連付けたり未回答に戻したりできます。候補者の発言全体を根拠にし、本人が修正した部分を区別します。残り 2 分で新しい要約を要求します。**Sync topic** で進捗と要約を再要求できます。

Vercel では経歴処理、開始、コールバック、終了を別々の Node 24 インスタンスで実行できます。署名鍵または App Certificate を統一し、チャネル別の Agora Agent 一覧取得を有効にします。稼働中の Agent が 1 件の場合のみメッセージを配信し、ブラウザーが操作 ID の重複を除外します。PDF はサーバー上の WebAssembly サンドボックスで処理されます。セルフホストでは macOS sandbox-exec または Linux seccomp も使用し、Linux のインストールには C コンパイラと Linux ヘッダーが必要です。失敗時は貼り付けかサンプルを使ってください。

<a id="deployment"></a>

<a id="deploy-to-vercel"></a>

### Vercel へのデプロイ

[![Vercel にデプロイ](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2FAgoraIO-Community%2Fagora-recruitment-screening-assistant-demo&env=NEXT_PUBLIC_AGORA_APP_ID%2CNEXT_AGORA_APP_CERTIFICATE&envDescription=Agora%20App%20ID%20and%20App%20Certificate%20from%20Agora%20Console.%20Enable%20Conversational%20AI%20for%20the%20project.&envLink=https%3A%2F%2Fdocs.agora.io%2Fen%2Fintroduction%2Fconsole-setup&project-name=agora-recruitment-screening-assistant-demo&repository-name=agora-recruitment-screening-assistant-demo)

1. ボタンからリポジトリを自分の Git アカウントにクローンし、Vercel に取り込みます。
2. **Next.js** と Node.js 24 を選びます。
3. **Environment Variables** で `NEXT_PUBLIC_AGORA_APP_ID` と `NEXT_AGORA_APP_CERTIFICATE` を設定してデプロイします。

Community の公式デモは、GitHub Actions で検証に成功した後に本番へデプロイします。README やドキュメントのみの変更ではデプロイせず、`main` のアプリ、静的アセット、依存関係、ビルド設定の変更で実行します。認証情報、パスフィルター、手動デプロイは[メンテナー向けデプロイ設定（英語）](https://github.com/AgoraIO-Community/agora-recruitment-screening-assistant-demo/blob/main/docs/npm-release.md#production-website-deployment-with-github-actions)を参照してください。本番デプロイの workflow は Community リポジトリでのみ実行します。

<a id="how-it-works"></a>

## 使い方


1. 公開求人のみプロセス内で 5 分間キャッシュします。掲載終了や変更時は選び直すか再確認します。面接中の求人内容は固定されます。
2. サーバーの一時プロセスで文書を処理し、ブラウザーのメモリで確認します。確認の有効期間は 15 分です。開始時に確認済みの項目と求人情報を Agora と設定したモデルサービスに渡します。音声と文字起こしには各社の保持方針が適用されます。
3. 英語で “I helped six customer teams get started.” と話し、求人の要件を質問します。不明点はご自身で採用担当者に確認してください。デモからの連絡はありません。
4. 通話中は **Request notes** でメモの送信や再送をリクエストできます。通話終了後、パソコンでは左右に並んだ文字起こしとメモを個別にスクロールできます。スマートフォンでは文字起こしの下の **Review interview notes** を開きます。内容を修正し、**Confirm notes** で確定するとダウンロードできます。再読み込みやクリアで消えます。保存済みファイルは別途管理してください。

[ARCHITECTURE.md](ARCHITECTURE.md) · [RECIPE.md](RECIPE.md)

<a id="faq-and-limitations"></a>

<a id="faq"></a>

## よくある質問

### どのファイルに対応しますか？

テキスト PDF は Vercel では 4.5 MB、セルフホストでは 5 MB までです。いずれも 10 ページ、30,000 文字までです。[LinkedIn のデスクトップ版からの出力](https://www.linkedin.com/help/linkedin/answer/a541960/) にも同じ検査を適用します。スキャン、暗号化、未対応のアクション、不明な表示形式、疑わしい指示を含む場合は、見える経歴を貼り付けるかサンプルを使用してください。URL の取得、OCR、DOCX には対応しません。ファイルの拒否は採用評価とは無関係です。

### 機能が利用できない場合は？

求人、確認状態、マイク、HTTPS または localhost、プロジェクトの権限と `pnpm run doctor` を確認します。求人は変わる場合があります。子プロセスと WASM を使える Node.js 環境が必要です。ホスティング側のサイズ制限も適用されます。Inspector では文字起こしを含む診断情報を別途出力できます。安全に保管してください。

<a id="customize"></a>

### カスタマイズとテスト

質問は `lib/agent-config.ts`、画面文言は `lib/presentation.ts` で変更できます。サーバーの権限確認は維持してください。`pnpm run verify` と、別途 `pnpm run verify:docker` を実行します。開発サーバーを起動し、Chrome で `node scripts/browser-interview.mjs` を実行します。公開求人、架空の経歴、模擬 SDK を使用します。実際の音声とコールバックは別途確認してください。

## ライセンスと出典

[MIT License](LICENSE) の下で公開しています。[第三者の権利表記](THIRD_PARTY_NOTICES.md)を保持してください。

<a id="more"></a>

## 関連リンク

- **[Recipes](https://recipes.agora.io/)：** Agora のデモや連携例を探せます。
- **[Docs](https://docs.agora.io/en/ai)：** 音声 Agent の構築と拡張を学べます。
- **[Console](https://console.agora.io/)：** プロジェクト、認証情報、使用量を管理します。

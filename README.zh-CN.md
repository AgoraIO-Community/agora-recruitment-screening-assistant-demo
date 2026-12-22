# Agora 招聘初筛助手演示

[English](README.md) | [简体中文](README.zh-CN.md) | [日本語](README.ja.md)

> **Conversational AI v3：** 此分支通过 `agora-agents` 3 使用 Agora Conversational AI v3 API。之前的 v2 Engine 版本保留在 [`v2` 分支](https://github.com/AgoraIO-Community/agora-recruitment-screening-assistant-demo/tree/v2)。

本文仅翻译文档；应用界面和语音对话仍使用英语。请使用下方英文示例试说，中文仅供理解。

用 Agora 公开岗位和虚构或本人复核的资料，在浏览器里练习语音初面。线上演示和已发布的创建工具可能与本地代码不同。

**[在线体验 →](https://agora-recruitment-screening-assista.vercel.app/?utm_source=github&utm_medium=referral&utm_campaign=recipes_top10&utm_content=readme_live_demo_v1)**

**[在 Agora Recipes 探索更多语音 AI 演示 →](https://recipes.agora.io/topics/popular-use-cases?utm_source=github&utm_medium=referral&utm_campaign=recipes_top10&utm_content=readme_topics_v1#recipes)**

[![Agora](https://img.shields.io/badge/Voice_AI-Agora-099DFD)](https://www.agora.io/en/products/conversational-ai-engine/)
[![Next.js](https://img.shields.io/badge/Next.js-black?logo=nextdotjs&logoColor=white)](https://nextjs.org/docs)
[![MIT License](https://img.shields.io/badge/License-MIT-green)](LICENSE)

[功能](#features) · [技术栈](#tech-stack) · [本地运行](#run-locally) · [部署到 Vercel](#deploy-to-vercel) · [使用流程](#how-it-works) · [定制](#customize) · [常见问题](#faq) · [更多](#more)

<a id="what-you-can-do"></a>

<a id="features"></a>

## 功能

- 从 [Rippling 公开列表](https://ats.rippling.com/agora/jobs) 选岗，核对来源和抓取时间。过期时先刷新。
- 使用虚构示例、粘贴匿名经历，或上传文本 PDF（含 LinkedIn 导出）。可修改并重新检查提取结果。
- 用实际例子回答追问，可跳过、要求重复、询问岗位或随时结束。
- 复核事实和未回答问题，确认后可在本地下载 JSON。无自动评分、录用决定、投递或候选人数据库。
- **语音与转写：** 口头回答并查看识别出的对话文字。
- **意见反馈：** 通话结束后告诉我们体验如何、你想做什么。如果这不是你的场景，点击开始按钮下方的 **Don't see your use case?**。自托管时，在 `lib/submit-feedback.ts` 中配置提交方式即可收集反馈。

<a id="tech-stack"></a>

## 技术栈

- **前端：**  Next.js、React、TypeScript。
- **语音 AI：**  Agora Conversational AI、Agents SDK、RTC、RTM。
- **模型：**  Deepgram STT、OpenAI LLM、MiniMax TTS。

<a id="quick-start"></a>

<a id="run-it"></a>

<a id="try-it"></a>

<a id="conversation"></a>

## 快速开始

<a id="run-locally"></a>

### 使用 npm 创建项目

使用 Node.js 24 创建完整、可编辑的项目：

```bash
npx agora-recruitment-screening-assistant-demo@latest my-app
cd my-app
```

然后按照下方步骤安装依赖并配置凭据。目标目录必须不存在或为空；生成器不会安装依赖或配置凭据。`@latest` 使用 npm 最新已发布版本，可能与仓库不同。维护者请参阅 [npm 发布与 Vercel 自动化说明（英文）](https://github.com/AgoraIO-Community/agora-recruitment-screening-assistant-demo/blob/main/docs/npm-release.md)。

### 本地运行

需要 Node.js 24、pnpm 9.15.9，以及已启用 Conversational AI 的 [Agora 项目](https://console.agora.io/)。

**1. 安装与配置**

克隆或下载本仓库，然后在仓库目录中打开终端。

```bash
pnpm install --frozen-lockfile

if [ ! -f .env.local ]; then
  cp env.local.example .env.local
fi
```

在 [Agora Console](https://console.agora.io/) 创建或选择项目。打开 **Manage credentials**，将 **App ID** 和 **Primary certificate** 复制到 `.env.local`（[操作说明](https://docs.agora.io/en/introduction/console-setup)）：

```dotenv
NEXT_PUBLIC_AGORA_APP_ID=your_agora_app_id
NEXT_AGORA_APP_CERTIFICATE=your_agora_app_certificate
INTERVIEW_TOOL_ORIGIN=
AGORA_CUSTOMER_ID=
AGORA_CUSTOMER_SECRET=
INTERVIEW_SIGNING_SECRET=
```

默认语音和语言模型无需单独配置 API Key。App Certificate 仅限服务端使用，请保存在 `.env.local`，不要暴露在浏览器代码中。配置模板见 [env.local.example](env.local.example)。

**2. 启动应用**

```bash
pnpm run doctor
pnpm run dev --port 3212
```

前两项用于语音，项目需开启 Conversational AI 和 Signaling。要使用助手驱动的话题进度、摘要和语音停止请求，请在服务端配置 `INTERVIEW_TOOL_ORIGIN`（公网 HTTPS 源地址，无结尾斜杠）、Agora REST 的 `AGORA_CUSTOMER_ID` 和 `AGORA_CUSTOMER_SECRET`，并确保助手可访问 `/api/interview-tool`。仅本机地址无法接收云端回调。缺少配置时可使用口头总结、自动生成的本地转写草稿和结束按钮。可选的 `INTERVIEW_SIGNING_SECRET` 建议使用至少 32 字节的共享随机密钥，默认基于服务端证书签名。私密配置不得暴露给浏览器。

打开 http://localhost:3212，复核岗位和个人资料，勾选确认与同意后选择 **Start screening interview**，再允许麦克风。

每次会话满 10 分钟自动结束，点击 Start again 可重新开始。

招聘人员跟进项只包含你实际提出且尚未得到回答的岗位问题。点击 **Skip** 会直接进入下一题，只有当前面试官的问题完整时，草稿才会记录跳过项。确认前请核对摘要，尤其是打断面试官之后。为了保留完整原话，经历示例可能同时包含切换话题的请求。

按地点展示岗位已公开的薪资。提取后可核对原文行和遗漏数量。普通网页及邮件链接注释会被移除，不访问目标。跳过的问题可以关联后来的回答或恢复未回答状态。浏览器使用候选人的完整发言作为证据，单独标出本人更正。剩余两分钟时会请求新摘要，漏收消息可用 **Sync topic** 重新请求进度和摘要。

Vercel 上的资料处理、启动、工具回调和停止可由不同的 Node 24 实例执行。各实例使用一致的签名密钥或 App Certificate，项目需允许按频道查询 Agora Agent。仅在频道内确认有唯一运行中的 Agent 时才发送工具消息，浏览器按操作 ID 去重。PDF 仍在服务端的 WebAssembly 沙箱内处理。自托管时额外启用 macOS sandbox-exec 或 Linux seccomp，后者安装时需要 C 编译器和内核头文件。解析失败时可粘贴或使用示例。

<a id="deployment"></a>

<a id="deploy-to-vercel"></a>

### 部署到 Vercel

[![部署到 Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2FAgoraIO-Community%2Fagora-recruitment-screening-assistant-demo&env=NEXT_PUBLIC_AGORA_APP_ID%2CNEXT_AGORA_APP_CERTIFICATE&envDescription=Agora%20App%20ID%20and%20App%20Certificate%20from%20Agora%20Console.%20Enable%20Conversational%20AI%20for%20the%20project.&envLink=https%3A%2F%2Fdocs.agora.io%2Fen%2Fintroduction%2Fconsole-setup&project-name=agora-recruitment-screening-assistant-demo&repository-name=agora-recruitment-screening-assistant-demo)

1. 点击按钮，将本仓库克隆到你的 Git 账户并导入 Vercel。
2. 选择 **Next.js** 和 Node.js 24。
3. 在 **Environment Variables** 中填写 `NEXT_PUBLIC_AGORA_APP_ID` 和 `NEXT_AGORA_APP_CERTIFICATE`，然后部署。

Community 官方演示站通过 GitHub Actions 在验证通过后部署生产环境。仅修改 README 或文档不会部署；`main` 上的应用、静态资源、依赖和构建配置变更会触发部署。凭据、路径过滤和手动部署详见[维护者部署说明（英文）](https://github.com/AgoraIO-Community/agora-recruitment-screening-assistant-demo/blob/main/docs/npm-release.md#production-website-deployment-with-github-actions)。生产部署 workflow 仅在 Community 仓库运行。

<a id="how-it-works"></a>

## 使用流程


1. 仅公开岗位使用进程内五分钟缓存。岗位关闭或变更需重新选择或复核。进行中的面试固定使用开始时的版本。
2. 服务端临时进程处理文档，浏览器仅在内存中保留资料，复核凭证 15 分钟过期。启动时将确认字段和岗位信息交给 Agora 及配置的模型服务。语音及转写的留存受各服务商政策约束。
3. 用英语试说 “I helped six customer teams get started.” 再询问岗位要求。缺失信息由你另行向招聘人员确认，演示不会联系对方。
4. 通话中用 **Request notes** 请求发送或重发笔记。通话结束后，桌面端可分别滚动左右两栏，对照转写修改笔记。手机端可在转写下方展开 **Review interview notes**。点击 **Confirm notes** 后即可下载。刷新或清除会删除本页内容，已下载文件需自行管理。

[ARCHITECTURE.md](ARCHITECTURE.md) · [RECIPE.md](RECIPE.md)

<a id="faq-and-limitations"></a>

<a id="faq"></a>

## 常见问题

### 支持哪些文件？

文本 PDF 在 Vercel 上限 4.5 MB，自托管上限 5 MB，均限 10 页和 30,000 字符。[LinkedIn 桌面导出](https://www.linkedin.com/help/linkedin/answer/a541960/) 适用相同检查。扫描件、加密文件、不支持的文档动作、无法确认可见性的版式或可疑指令可能被拒绝，可粘贴可见经历或使用示例。无需提供链接，不抓取网页，不支持 OCR 或 DOCX。拒绝文件与候选人评价无关。

### 功能不可用时怎么办？

核对岗位、确认状态、麦克风、HTTPS 或 localhost、项目权限并运行 `pnpm run doctor`。公开岗位可能变化。部署需支持子进程和 WASM 的 Node.js 环境，平台可能有更低的上传限制。Inspector 另可导出含转写的诊断信息，请妥善保管。

<a id="customize"></a>

### 定制和测试

在 `lib/agent-config.ts` 修改问题，在 `lib/presentation.ts` 修改界面文案，保留服务端权限校验。运行 `pnpm run verify`，Docker 单独运行 `pnpm run verify:docker`。本地开发服务启动后，用已安装的 Chrome 运行 `node scripts/browser-interview.mjs`。测试使用公开岗位、虚构资料和模拟 SDK。真实语音和回调需单独验证。

## 许可与来源

采用 [MIT License](LICENSE)。请保留[第三方声明](THIRD_PARTY_NOTICES.md)。

<a id="more"></a>

## 更多

- **[Recipes](https://recipes.agora.io/)：** 探索更多 Agora 演示与集成。
- **[Docs](https://docs.agora.io/en/ai)：** 学习构建和扩展语音 Agent。
- **[Console](https://console.agora.io/)：** 创建项目，管理凭据和用量。

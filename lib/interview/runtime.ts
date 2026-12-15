// The build flag also covers prebuilt Vercel output where system environment
// variables are disabled at runtime. Local integration tests set VERCEL=1.
export const serverless = () =>
  process.env.VERCEL === '1' || process.env.NEXT_PUBLIC_INTERVIEW_VERCEL === '1';
export const pdfLimit = () => (serverless() ? 4_500_000 : 5_000_000);

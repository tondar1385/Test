// supabase/functions/github-commit/index.ts
// Edge Function برای ساخت/به‌روزرسانی فایل در مخزن گیت‌هاب
// با پشتیبانی از مخازن خالی (auto-init با README.md)

import { serve } from "https://deno.land/std@0.224.0/http/server.ts";

const GITHUB_API = "https://api.github.com";
const DEFAULT_BRANCH = "main";

interface CommitRequest {
  owner: string;
  repo: string;
  branch?: string;
  path: string;
  content: string;
  commitMessage: string;
}

/** تبدیل رشته UTF-8 به Base64 (سازگار با فارسی و ایموجی) */
function toBase64(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

/** درخواست به GitHub API با هدرهای استاندارد */
async function gh(url: string, token: string, init: RequestInit = {}): Promise<Response> {
  return fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "Bilt-Agent",
      "Content-Type": "application/json",
      ...(init.headers ?? {}),
    },
  });
}

/** بررسی خالی بودن مخزن (size === 0 یعنی هیچ کامیتی ندارد) */
async function isRepoEmpty(owner: string, repo: string, token: string): Promise<boolean> {
  const res = await gh(`${GITHUB_API}/repos/${owner}/${repo}`, token);
  if (!res.ok) {
    throw new Error(`repo lookup failed: ${res.status} ${await res.text()}`);
  }
  const data = await res.json();
  return data.size === 0;
}

/** مقداردهی اولیه مخزن خالی با ساخت README.md (اولین کامیت) */
async function initializeRepo(
  owner: string,
  repo: string,
  branch: string,
  token: string,
): Promise<void> {
  const readme = `# ${repo}\n\n> این مخزن به‌صورت خودکار توسط **Bilt-Agent** مقداردهی اولیه شد.\n`;
  const res = await gh(`${GITHUB_API}/repos/${owner}/${repo}/contents/README.md`, token, {
    method: "PUT",
    body: JSON.stringify({
      message: "chore: initialize repository",
      content: toBase64(readme),
      branch,
    }),
  });
  if (!res.ok) {
    throw new Error(`init failed: ${res.status} ${await res.text()}`);
  }
}

/** گرفتن SHA فایل موجود (برای update) — اگر نبود undefined برمی‌گرداند */
async function getFileSha(
  owner: string,
  repo: string,
  path: string,
  branch: string,
  token: string,
): Promise<string | undefined> {
  const res = await gh(
    `${GITHUB_API}/repos/${owner}/${repo}/contents/${path}?ref=${branch}`,
    token,
  );
  if (res.status === 404) return undefined;
  if (!res.ok) {
    throw new Error(`file lookup failed: ${res.status} ${await res.text()}`);
  }
  const data = await res.json();
  return data.sha;
}

/** منطق اصلی: init در صورت خالی بودن، سپس ساخت/به‌روزرسانی فایل */
async function putFile(req: CommitRequest, token: string) {
  const branch = req.branch ?? DEFAULT_BRANCH;

  // 1) اگر مخزن خالی است، ابتدا با README مقداردهی اولیه کن
  if (await isRepoEmpty(req.owner, req.repo, token)) {
    await initializeRepo(req.owner, req.repo, branch, token);
  }

  // 2) اگر فایل از قبل وجود دارد، SHA آن را بگیر (برای update)
  const sha = await getFileSha(req.owner, req.repo, req.path, branch, token);

  // 3) فایل اصلی را بساز/به‌روزرسانی کن
  const res = await gh(
    `${GITHUB_API}/repos/${req.owner}/${req.repo}/contents/${req.path}`,
    token,
    {
      method: "PUT",
      body: JSON.stringify({
        message: req.commitMessage,
        content: toBase64(req.content),
        branch,
        ...(sha ? { sha } : {}),
      }),
    },
  );

  if (!res.ok) {
    throw new Error(`commit failed: ${res.status} ${await res.text()}`);
  }
  return await res.json();
}

serve(async (req) => {
  try {
    const token = Deno.env.get("GITHUB_TOKEN");
    if (!token) throw new Error("GITHUB_TOKEN env var is missing");

    const body = (await req.json()) as CommitRequest;
    if (!body.owner || !body.repo || !body.path || !body.commitMessage) {
      throw new Error("owner, repo, path and commitMessage are required");
    }

    const result = await putFile(body, token);
    return new Response(JSON.stringify({ ok: true, result }), {
      headers: { "Content-Type": "application/json" },
    });
  } catch (err) {
    return new Response(
      JSON.stringify({ ok: false, error: (err as Error).message }),
      { status: 500, headers: { "Content-Type": "application/json" } },
    );
  }
});

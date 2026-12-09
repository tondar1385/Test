// supabase/functions/github-commit/index.ts
// Edge Function: ایجاد/به‌روزرسانی فایل در مخزن گیت‌هاب با Contents API
// - مقداردهی اولیه مخزن خالی با یک README (تک درخواست)
// - محدودیت زمانی ۱۰ ثانیه روی هر درخواست به گیت‌هاب

const GITHUB_API = "https://api.github.com";
const REQUEST_TIMEOUT_MS = 10_000;

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

interface CommitRequest {
  owner: string;
  repo: string;
  path: string;
  content: string;
  message?: string;
  branch?: string;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function toBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

async function ghFetch(
  url: string,
  token: string,
  init: RequestInit = {},
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    return await fetch(url, {
      ...init,
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "bilt-agent",
        ...(init.headers ?? {}),
      },
    });
  } finally {
    clearTimeout(timer);
  }
}

async function isRepoEmpty(
  owner: string,
  repo: string,
  token: string,
): Promise<boolean> {
  const res = await ghFetch(`${GITHUB_API}/repos/${owner}/${repo}`, token);
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`repo check failed (${res.status}): ${text}`);
  }
  const data = await res.json();
  return data.size === 0;
}

async function initRepo(
  owner: string,
  repo: string,
  token: string,
  branch: string,
): Promise<void> {
  const res = await ghFetch(
    `${GITHUB_API}/repos/${owner}/${repo}/contents/README.md`,
    token,
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        message: "chore: initialize repository",
        content: toBase64("# Test\n\nInitialized by Bilt-Agent.\n"),
        branch,
      }),
    },
  );
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`init failed (${res.status}): ${text}`);
  }
}

async function getFileSha(
  owner: string,
  repo: string,
  path: string,
  branch: string,
  token: string,
): Promise<string | null> {
  const res = await ghFetch(
    `${GITHUB_API}/repos/${owner}/${repo}/contents/${encodeURIComponent(path)}?ref=${branch}`,
    token,
  );
  if (!res.ok) return null;
  const data = await res.json();
  return data?.sha ?? null;
}

async function putFile(
  owner: string,
  repo: string,
  path: string,
  content: string,
  message: string,
  branch: string,
  token: string,
): Promise<{ commit: string; url: string }> {
  const sha = await getFileSha(owner, repo, path, branch, token);
  const body: Record<string, unknown> = {
    message,
    content: toBase64(content),
    branch,
  };
  if (sha) body.sha = sha;

  const res = await ghFetch(
    `${GITHUB_API}/repos/${owner}/${repo}/contents/${encodeURIComponent(path)}`,
    token,
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    },
  );
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`put file failed (${res.status}): ${text}`);
  }
  const data = await res.json();
  return {
    commit: data?.commit?.sha ?? "",
    url: data?.content?.html_url ?? "",
  };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed" }, 405);
  }

  const token = Deno.env.get("GITHUB_TOKEN");
  if (!token) {
    return jsonResponse({ error: "GITHUB_TOKEN is not configured" }, 500);
  }

  let payload: CommitRequest;
  try {
    payload = await req.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON body" }, 400);
  }

  const { owner, repo, path, content, message, branch = "main" } = payload;
  if (!owner || !repo || !path || typeof content !== "string") {
    return jsonResponse(
      { error: "owner, repo, path, content are required" },
      400,
    );
  }

  try {
    const empty = await isRepoEmpty(owner, repo, token);
    let initialized = false;
    if (empty) {
      await initRepo(owner, repo, token, branch);
      initialized = true;
    }

    const result = await putFile(
      owner,
      repo,
      path,
      content,
      message ?? `chore: add ${path}`,
      branch,
      token,
    );

    return jsonResponse({
      ok: true,
      initialized,
      commit: result.commit,
      url: result.url,
    });
  } catch (err) {
    const isAbort = err instanceof Error && err.name === "AbortError";
    const msg = err instanceof Error ? err.message : String(err);
    return jsonResponse(
      { error: isAbort ? "GitHub request timed out" : msg },
      isAbort ? 504 : 500,
    );
  }
});

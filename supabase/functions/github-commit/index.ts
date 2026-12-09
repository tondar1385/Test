// supabase/functions/github-commit/index.ts
// Supabase Edge Function: commit a file to a GitHub repository.
// Handles empty repositories by initializing them with a README first.

import { serve } from "https://deno.land/std@0.224.0/http/server.ts";

const GITHUB_API = "https://api.github.com";
const REQUEST_TIMEOUT_MS = 10_000;
const DEFAULT_BRANCH = "main";
const INIT_FILE = "README.md";
const INIT_CONTENT = "# Repository\n\nInitialized automatically by Bilt-Agent.\n";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function toBase64(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function encodePath(path: string): string {
  return path.split("/").map(encodeURIComponent).join("/");
}

async function ghFetch(url: string, token: string, init: RequestInit = {}): Promise<Response> {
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
        "User-Agent": "Bilt-Agent",
        ...(init.headers ?? {}),
      },
    });
  } catch (err) {
    if ((err as Error)?.name === "AbortError") {
      throw new Error(`GitHub request timed out after ${REQUEST_TIMEOUT_MS}ms: ${url}`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function isRepoEmpty(owner: string, repo: string, token: string): Promise<boolean> {
  const res = await ghFetch(`${GITHUB_API}/repos/${owner}/${repo}`, token);
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Repo lookup failed (${res.status}): ${text}`);
  }
  const data = await res.json();
  return (data.size ?? 0) === 0;
}

async function initRepo(owner: string, repo: string, token: string, branch: string): Promise<void> {
  const res = await ghFetch(`${GITHUB_API}/repos/${owner}/${repo}/contents/${INIT_FILE}`, token, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      message: "chore: initialize repository",
      content: toBase64(INIT_CONTENT),
      branch,
    }),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Repo init failed (${res.status}): ${text}`);
  }
  await res.text();
}

async function ensureRepoInitialized(
  owner: string,
  repo: string,
  token: string,
  branch: string,
  targetPath: string,
): Promise<boolean> {
  if (targetPath === INIT_FILE) return false;
  if (await isRepoEmpty(owner, repo, token)) {
    await initRepo(owner, repo, token, branch);
    return true;
  }
  return false;
}

async function getFileSha(
  owner: string,
  repo: string,
  path: string,
  token: string,
  branch: string,
): Promise<string | null> {
  const res = await ghFetch(
    `${GITHUB_API}/repos/${owner}/${repo}/contents/${encodePath(path)}?ref=${encodeURIComponent(branch)}`,
    token,
  );
  if (res.status === 404) return null;
  if (!res.ok) return null;
  const data = await res.json();
  return typeof data.sha === "string" ? data.sha : null;
}

async function putFile(
  owner: string,
  repo: string,
  path: string,
  content: string,
  message: string,
  token: string,
  branch: string,
): Promise<{ commit?: { sha?: string } }> {
  const sha = await getFileSha(owner, repo, path, token, branch);
  const body: Record<string, unknown> = {
    message,
    content: toBase64(content),
    branch,
  };
  if (sha) body.sha = sha;

  const res = await ghFetch(
    `${GITHUB_API}/repos/${owner}/${repo}/contents/${encodePath(path)}`,
    token,
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    },
  );
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Commit failed (${res.status}): ${text}`);
  }
  return res.json();
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    const token = Deno.env.get("GITHUB_TOKEN");
    if (!token) throw new Error("GITHUB_TOKEN secret is not configured");

    const payload = await req.json();
    const { owner, repo, path, content, message, branch = DEFAULT_BRANCH } = payload ?? {};

    if (!owner || !repo || !path || typeof content !== "string") {
      return json({ error: "Missing required fields: owner, repo, path, content" }, 400);
    }

    const initialized = await ensureRepoInitialized(owner, repo, token, branch, path);

    const result = await putFile(
      owner,
      repo,
      path,
      content,
      message || `chore: update ${path}`,
      token,
      branch,
    );

    return json({
      ok: true,
      initialized,
      path,
      commit: result?.commit?.sha ?? null,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return json({ error: msg }, 500);
  }
});

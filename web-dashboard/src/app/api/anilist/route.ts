const ANILIST_ENDPOINT = "https://graphql.anilist.co";
const MAX_BODY_BYTES = 4096;
const MAX_BATCH_QUERIES = 6;
const MAX_QUERY_LENGTH = 200;
const UPSTREAM_TIMEOUT_MS = 8000;

const RETRY_AFTER_RE = /^[\w:, -]+$/;

const SEARCH_QUERY = `query ($search: String) {
  Page(page: 1, perPage: 10) {
    media(search: $search, type: ANIME, sort: SEARCH_MATCH, status_in: [FINISHED, RELEASING, HIATUS]) {
      id
      title { english romaji native }
      episodes
      status
      seasonYear
      format
    }
  }
}`;

function jsonResponse(
  body: unknown,
  status = 200,
  extraHeaders?: Record<string, string>,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...extraHeaders,
    },
  });
}

function firstHeaderToken(value: string | null): string {
  return (value || "").split(",")[0].trim();
}

function isSameOrigin(request: Request): boolean {
  if ((request.headers.get("sec-fetch-site") || "").toLowerCase() === "cross-site") {
    return false;
  }

  const origin = request.headers.get("origin");
  if (!origin || origin === "null") {
    return false;
  }

  let originUrl: URL;
  try {
    originUrl = new URL(origin);
  } catch {
    return false;
  }

  const requestUrl = new URL(request.url);
  const expectedHost = (
    firstHeaderToken(request.headers.get("x-forwarded-host")) ||
    firstHeaderToken(request.headers.get("host")) ||
    requestUrl.host
  ).toLowerCase();
  const expectedProto = (
    firstHeaderToken(request.headers.get("x-forwarded-proto")) ||
    requestUrl.protocol.replace(/:$/, "")
  ).toLowerCase();

  return (
    originUrl.host === expectedHost &&
    originUrl.protocol === `${expectedProto}:`
  );
}

async function readBodyWithLimit(
  request: Request,
  limitBytes: number,
): Promise<{ ok: true; text: string } | { ok: false; status: 413 }> {
  const rawLength = request.headers.get("content-length");
  if (rawLength !== null) {
    const parsedLength = Number(rawLength);
    if (Number.isFinite(parsedLength) && parsedLength > limitBytes) {
      return { ok: false, status: 413 };
    }
  }

  if (!request.body) {
    return { ok: true, text: "" };
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      totalBytes += value.byteLength;
      if (totalBytes > limitBytes) {
        await reader.cancel();
        return { ok: false, status: 413 };
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return { ok: true, text: new TextDecoder().decode(combined) };
}

function buildScheduleBatchQuery(queries: string[]): {
  query: string;
  variables: Record<string, string>;
} {
  const varDefs = queries.map((_, i) => `$q${i}: String`).join(", ");
  const fields = queries
    .map(
      (_, i) => `
        s${i}: Page(page: 1, perPage: 6) {
          media(search: $q${i}, type: ANIME, sort: SEARCH_MATCH) {
            id
            title { english romaji native }
            synonyms
            status
            episodes
            nextAiringEpisode { episode airingAt }
          }
        }
      `,
    )
    .join("\n");

  const variables: Record<string, string> = {};
  queries.forEach((q, i) => {
    variables[`q${i}`] = q;
  });

  return {
    query: `query (${varDefs}) {\n${fields}\n}`,
    variables,
  };
}

function isValidQueryString(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.trim().length >= 1 &&
    value.length <= MAX_QUERY_LENGTH
  );
}

function parseActionPayload(
  rawText: string,
): { query: string; variables: Record<string, unknown> } | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return null;
  }

  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return null;
  }

  const obj = parsed as Record<string, unknown>;
  const keys = Object.keys(obj);

  if (obj.action === "schedule_batch") {
    if (
      keys.length !== 2 ||
      !keys.includes("action") ||
      !keys.includes("queries") ||
      !Array.isArray(obj.queries) ||
      obj.queries.length < 1 ||
      obj.queries.length > MAX_BATCH_QUERIES ||
      !obj.queries.every(isValidQueryString)
    ) {
      return null;
    }
    return buildScheduleBatchQuery(obj.queries);
  }

  if (obj.action === "search") {
    if (
      keys.length !== 2 ||
      !keys.includes("action") ||
      !keys.includes("query") ||
      !isValidQueryString(obj.query)
    ) {
      return null;
    }
    return {
      query: SEARCH_QUERY,
      variables: { search: obj.query },
    };
  }

  return null;
}

export async function POST(request: Request): Promise<Response> {
  const contentType = request.headers.get("content-type") || "";
  if (!/^application\/json\b/i.test(contentType)) {
    return jsonResponse({ error: "Unsupported Media Type" }, 415);
  }

  if (!isSameOrigin(request)) {
    return jsonResponse({ error: "Forbidden" }, 403);
  }

  const bodyResult = await readBodyWithLimit(request, MAX_BODY_BYTES);
  if (!bodyResult.ok) {
    return jsonResponse({ error: "Payload Too Large" }, 413);
  }

  const graphqlPayload = parseActionPayload(bodyResult.text);
  if (!graphqlPayload) {
    return jsonResponse({ error: "Invalid request payload" }, 400);
  }

  try {
    const upstream = await fetch(ANILIST_ENDPOINT, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(graphqlPayload),
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });

    if (upstream.status === 429) {
      const retryAfter = upstream.headers.get("retry-after");
      const extraHeaders =
        retryAfter && RETRY_AFTER_RE.test(retryAfter)
          ? { "Retry-After": retryAfter }
          : undefined;
      return jsonResponse({ error: "Rate limit exceeded" }, 429, extraHeaders);
    }

    if (!upstream.ok) {
      return jsonResponse({ error: "Upstream error" }, 502);
    }

    const json = (await upstream.json()) as {
      data?: unknown;
      errors?: unknown;
    };

    const responseBody: Record<string, unknown> = { data: json.data };
    if (json.errors) {
      responseBody.errors = json.errors;
    }

    return jsonResponse(responseBody, 200);
  } catch (err: unknown) {
    if (
      err instanceof Error &&
      (err.name === "TimeoutError" || err.name === "AbortError")
    ) {
      return jsonResponse({ error: "Upstream timeout" }, 504);
    }
    return jsonResponse({ error: "Upstream error" }, 502);
  }
}

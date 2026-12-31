import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "./route";

const ORIGIN = "https://raybrook.example";
const URL = `${ORIGIN}/api/anilist`;

function makeRequest(
  body: unknown,
  headers: Record<string, string> = {},
  rawBody?: string,
): Request {
  return new Request(URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: ORIGIN,
      Host: "raybrook.example",
      "Sec-Fetch-Site": "same-origin",
      ...headers,
    },
    body: rawBody !== undefined ? rawBody : JSON.stringify(body),
  });
}

function makeChunkedRequestWithoutContentLength(totalBytes: number): Request {
  const chunk = new Uint8Array(1024).fill(97); // 'a'
  let remaining = totalBytes;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (remaining <= 0) {
        controller.close();
        return;
      }
      const size = Math.min(chunk.byteLength, remaining);
      controller.enqueue(chunk.slice(0, size));
      remaining -= size;
    },
  });

  return new Request(URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: ORIGIN,
      Host: "raybrook.example",
      "Sec-Fetch-Site": "same-origin",
    },
    body: stream,
    duplex: "half",
  } as RequestInit);
}

describe("POST /api/anilist", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("returns 415 when Content-Type is missing or not application/json", async () => {
    const missing = new Request(URL, {
      method: "POST",
      headers: { Origin: ORIGIN, Host: "raybrook.example" },
      body: JSON.stringify({ action: "search", query: "Frieren" }),
    });
    const res1 = await POST(missing);
    expect(res1.status).toBe(415);
    expect(res1.headers.get("Cache-Control")).toBe("no-store");
    expect(res1.headers.get("X-Content-Type-Options")).toBe("nosniff");

    const plain = makeRequest(
      { action: "search", query: "Frieren" },
      { "Content-Type": "text/plain" },
    );
    const res2 = await POST(plain);
    expect(res2.status).toBe(415);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns 403 when Origin is missing, null, cross-origin, or Sec-Fetch-Site is cross-site", async () => {
    const noOrigin = new Request(URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Host: "raybrook.example",
      },
      body: JSON.stringify({ action: "search", query: "Frieren" }),
    });
    expect((await POST(noOrigin)).status).toBe(403);

    const nullOrigin = makeRequest(
      { action: "search", query: "Frieren" },
      { Origin: "null" },
    );
    expect((await POST(nullOrigin)).status).toBe(403);

    const evilOrigin = makeRequest(
      { action: "search", query: "Frieren" },
      { Origin: "https://evil.example" },
    );
    expect((await POST(evilOrigin)).status).toBe(403);

    const crossSite = makeRequest(
      { action: "search", query: "Frieren" },
      { "Sec-Fetch-Site": "cross-site" },
    );
    expect((await POST(crossSite)).status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns 413 when payload exceeds 4096 bytes with or without Content-Length", async () => {
    const large = JSON.stringify({ action: "search", query: "x".repeat(4200) });
    const withLength = makeRequest(null, { "Content-Length": String(large.length) }, large);
    expect((await POST(withLength)).status).toBe(413);

    const withoutLength = makeChunkedRequestWithoutContentLength(4097);
    expect((await POST(withoutLength)).status).toBe(413);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns 400 for arbitrary GraphQL, unknown actions, extra keys, or invalid query bounds", async () => {
    const arbitrary = makeRequest({ query: "{ Viewer { id } }" });
    expect((await POST(arbitrary)).status).toBe(400);

    const unknownAction = makeRequest({ action: "viewer", query: "Frieren" });
    expect((await POST(unknownAction)).status).toBe(400);

    const extraKey = makeRequest({ action: "search", query: "Frieren", extra: true });
    expect((await POST(extraKey)).status).toBe(400);

    const emptyBatch = makeRequest({ action: "schedule_batch", queries: [] });
    expect((await POST(emptyBatch)).status).toBe(400);

    const oversizedBatch = makeRequest({
      action: "schedule_batch",
      queries: ["1", "2", "3", "4", "5", "6", "7"],
    });
    expect((await POST(oversizedBatch)).status).toBe(400);

    const blankQuery = makeRequest({ action: "search", query: "   " });
    expect((await POST(blankQuery)).status).toBe(400);

    const tooLongQuery = makeRequest({ action: "search", query: "a".repeat(201) });
    expect((await POST(tooLongQuery)).status).toBe(400);

    const badJson = makeRequest(null, {}, "{not-json");
    expect((await POST(badJson)).status).toBe(400);

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("forwards 429 with safe Retry-After, 504 on TimeoutError, and 502 on upstream 500", async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ errors: [] }), {
        status: 429,
        headers: { "Retry-After": "42" },
      }),
    );
    const res429 = await POST(makeRequest({ action: "search", query: "Frieren" }));
    expect(res429.status).toBe(429);
    expect(res429.headers.get("Retry-After")).toBe("42");

    const timeoutErr = new Error("Timed out");
    timeoutErr.name = "TimeoutError";
    fetchMock.mockRejectedValueOnce(timeoutErr);
    const res504 = await POST(makeRequest({ action: "search", query: "Frieren" }));
    expect(res504.status).toBe(504);

    fetchMock.mockResolvedValueOnce(new Response("boom", { status: 500 }));
    const res502 = await POST(makeRequest({ action: "search", query: "Frieren" }));
    expect(res502.status).toBe(502);
  });

  it("builds fixed server-side GraphQL queries for valid schedule_batch and search requests", async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ data: { s0: { media: [] }, s1: { media: [] } } }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    const batchRes = await POST(
      makeRequest({
        action: "schedule_batch",
        queries: ["Frieren", "Steins;Gate"],
      }),
    );
    expect(batchRes.status).toBe(200);
    expect(batchRes.headers.get("Cache-Control")).toBe("no-store");
    expect(batchRes.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(await batchRes.json()).toEqual({
      data: { s0: { media: [] }, s1: { media: [] } },
    });

    const [batchUrl, batchInit] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(batchUrl).toBe("https://graphql.anilist.co");
    const batchSent = JSON.parse(batchInit.body as string) as {
      query: string;
      variables: Record<string, string>;
    };
    expect(batchSent.variables).toEqual({ q0: "Frieren", q1: "Steins;Gate" });
    expect(batchSent.query).toContain("s0: Page(page: 1, perPage: 6)");
    expect(batchSent.query).toContain("s1: Page(page: 1, perPage: 6)");
    expect(batchSent.query).toContain("nextAiringEpisode");

    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          data: { Page: { media: [{ id: 154587 }] } },
          errors: [{ message: "partial" }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    const searchRes = await POST(
      makeRequest({ action: "search", query: "Frieren" }),
    );
    expect(searchRes.status).toBe(200);
    expect(searchRes.headers.get("Cache-Control")).toBe("no-store");
    expect(searchRes.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(await searchRes.json()).toEqual({
      data: { Page: { media: [{ id: 154587 }] } },
      errors: [{ message: "partial" }],
    });

    const [, searchInit] = fetchMock.mock.calls[1] as [string, RequestInit];
    const searchSent = JSON.parse(searchInit.body as string) as {
      query: string;
      variables: Record<string, string>;
    };
    expect(searchSent.variables).toEqual({ search: "Frieren" });
    expect(searchSent.query).toContain("Page(page: 1, perPage: 10)");
    expect(searchSent.query).toContain("status_in: [FINISHED, RELEASING, HIATUS]");
  });
});

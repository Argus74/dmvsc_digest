import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
// Loads the Worker before the tests start, so its slow first import does not count as test time.
import "../src/index.ts";

const get = (path: string) => exports.default.fetch(`https://example.com${path}`);

describe("worker", () => {
  it("answers the health check", async () => {
    const response = await get("/api/health");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
  });

  it("serves a stored image with its type", async () => {
    await env.MEDIA.put("posts/1/0", new Uint8Array([1, 2, 3]), {
      httpMetadata: { contentType: "image/jpeg" },
    });
    const response = await get("/media/posts/1/0");
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("image/jpeg");
    expect((await response.arrayBuffer()).byteLength).toBe(3);
  });

  it("returns 404 for a missing image and an unknown path", async () => {
    expect((await get("/media/nope")).status).toBe(404);
    expect((await get("/nope")).status).toBe(404);
  });
});

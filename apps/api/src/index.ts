import { serveMedia } from "./routes/media.ts";

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === "GET" && url.pathname === "/api/health") {
      return Response.json({ ok: true });
    }
    if (request.method === "GET" && url.pathname.startsWith("/media/")) {
      return serveMedia(env.MEDIA, url.pathname.slice("/media/".length));
    }
    return new Response("Not found", { status: 404 });
  },
} satisfies ExportedHandler<Env>;

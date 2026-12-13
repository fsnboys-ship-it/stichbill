// Cloudflare Pages advanced mode. Bind RETAIL to stich-bill-retail in production only.
// Preserve the client host so the Worker enforces the matching tenant.
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (
      url.hostname === "stichbill-clients.pages.dev" &&
      url.pathname === "/health"
    ) {
      const response = await env.RETAIL.fetch(
        new Request(url.origin + "/api/state"),
      );
      return new Response(response.status === 401 ? "Ready" : "Unavailable", {
        status: response.status === 401 ? 200 : 503,
      });
    }
    if (
      !/^[a-z0-9][a-z0-9-]*\.stichbill\.com$/.test(url.hostname) ||
      url.hostname === "www.stichbill.com"
    ) {
      return new Response("Open your shop link.", { status: 404 });
    }
    if (url.protocol !== "https:") {
      url.protocol = "https:";
      return Response.redirect(url.href, 308);
    }
    if (url.hostname === "admin.stichbill.com" && request.method === "GET" &&
        !url.pathname.startsWith("/api/") && url.pathname !== "/stitchbill-logo.png" &&
        url.pathname !== "/sw.js") {
      url.pathname = "/api/admin/portal";
      return env.RETAIL.fetch(new Request(url, request));
    }
    return env.RETAIL.fetch(request);
  },
};

// Frontend validation only. Vercel's Node API handlers are not Workers handlers.
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
      return Response.json({ error: 'API unavailable on this frontend preview' }, {
        status: 503,
        headers: { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' },
      });
    }
    if (!['GET', 'HEAD'].includes(request.method)) {
      return new Response('Method not allowed', { status: 405, headers: { Allow: 'GET, HEAD' } });
    }
    let response = await env.ASSETS.fetch(request);
    const acceptsHtml = request.headers.get('Accept')?.includes('text/html');
    const isAsset = /^\/(?:assets|data)(?:\/|$)/.test(url.pathname) || /\/[^/]*\.[^/]+$/.test(url.pathname);
    if (response.status === 404 && acceptsHtml && !isAsset) {
      url.pathname = '/index.html';
      response = await env.ASSETS.fetch(new Request(url, request));
    }
    const result = new Response(response.body, response);
    result.headers.set('X-Robots-Tag', 'noindex, nofollow');
    return result;
  },
};

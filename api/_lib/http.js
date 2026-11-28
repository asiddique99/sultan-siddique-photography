export function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers },
  });
}

export function siteOrigin(request) {
  const u = new URL(request.url);
  const host = request.headers.get("x-forwarded-host") || request.headers.get("host") || u.host;
  const proto = request.headers.get("x-forwarded-proto") || u.protocol.replace(":", "") || "https";
  return `${proto}://${host}`;
}

export async function readJson(request) {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

// Minimal Prodigi v5 client. The key's prefix picks the mode: sandbox_... (test) or live_...
const BASE = "https://api.prodigi.com/v5";

export async function prodigi(method, path, body, headers = {}) {
  const key = process.env.PRODIGI_API_KEY;
  if (!key) throw new Error("Prodigi is not set up yet");
  const res = await fetch(BASE + path, {
    method,
    headers: { "x-api-key": key, "content-type": "application/json", accept: "application/json", ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { message: text.slice(0, 300) };
  }
  if (!res.ok) {
    const issues = data && data.issues ? data.issues.map((i) => `${i.field || i.path || ""} ${i.message || ""}`.trim()).join("; ") : "";
    const err = new Error(`Prodigi ${res.status}: ${(data && (data.message || data.type)) || "error"}${issues ? " (" + issues + ")" : ""}`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

// Minimal FinerWorks API v3 client (https://v2.api.finerworks.com).
// Credentials: FINERWORKS_WEB_API_KEY and FINERWORKS_APP_KEY. Orders are sent in test mode
// unless FINERWORKS_LIVE is "true" (the app key must also be switched to live at FinerWorks).
const BASE = "https://v2.api.finerworks.com/v3/";

export async function finerworks(endpoint, body) {
  const web = process.env.FINERWORKS_WEB_API_KEY, app = process.env.FINERWORKS_APP_KEY;
  if (!web || !app) throw new Error("FinerWorks is not set up yet");
  const res = await fetch(BASE + endpoint, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json", web_api_key: web, app_key: app },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { message: text.slice(0, 300) }; }
  const st = data && data.status;
  if (!res.ok || (st && st.success === false)) {
    const msg = (st && st.message) || (data && (data.message || data.Message)) || `HTTP ${res.status}`;
    const err = new Error(`FinerWorks: ${msg}`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

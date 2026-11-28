import crypto from "node:crypto";

const COOKIE = "ssp_studio";
const MAX_AGE = 60 * 60 * 24 * 7; // 7 days

function secret() {
  const base = process.env.ADMIN_SESSION_SECRET || process.env.ADMIN_PASSWORD || "";
  return crypto.createHash("sha256").update("studio-session|" + base).digest();
}

function sign(value) {
  return crypto.createHmac("sha256", secret()).update(value).digest("base64url");
}

function safeEqual(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

export function passwordMatches(input) {
  const real = process.env.ADMIN_PASSWORD;
  if (!real || typeof input !== "string") return false;
  // Compare hashes so the comparison time does not depend on length.
  const h = (s) => crypto.createHash("sha256").update(s).digest("hex");
  return safeEqual(h(input), h(real));
}

export function sessionCookie() {
  const exp = Math.floor(Date.now() / 1000) + MAX_AGE;
  const value = `${exp}.${sign(String(exp))}`;
  return `${COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${MAX_AGE}`;
}

export function clearCookie() {
  return `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`;
}

export function isAdmin(request) {
  if (!process.env.ADMIN_PASSWORD) return false;
  const raw = request.headers.get("cookie") || "";
  const m = raw.split(/;\s*/).find((c) => c.startsWith(COOKIE + "="));
  if (!m) return false;
  const [exp, sig] = m.slice(COOKIE.length + 1).split(".");
  if (!exp || !sig) return false;
  if (Number(exp) < Date.now() / 1000) return false;
  return safeEqual(sig, sign(exp));
}

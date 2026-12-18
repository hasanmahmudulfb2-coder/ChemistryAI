// Signed-cookie sessions (no database lookup per request).
const crypto = require("crypto");
const COOKIE = "chemiai_session";
const secret = () => process.env.SESSION_SECRET || "";
const mac = p => crypto.createHmac("sha256", secret()).update(p).digest("base64url");
function sign(payload) { const p = Buffer.from(JSON.stringify(payload)).toString("base64url"); return p + "." + mac(p); }
function verify(tok) {
  if (!tok || secret().length < 24) return null;
  const [p, s] = String(tok).split("."); if (!p || !s) return null;
  const a = Buffer.from(s), b = Buffer.from(mac(p));
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try { const o = JSON.parse(Buffer.from(p, "base64url").toString()); return o.x > Date.now() / 1000 ? o : null; } catch { return null; }
}
function cookies(req) { const out = {}; String(req.headers.cookie || "").split(";").forEach(c => { const i = c.indexOf("="); if (i > 0) out[c.slice(0, i).trim()] = c.slice(i + 1).trim(); }); return out; }
function setCookie(res, tok, maxAge) { res.setHeader("Set-Cookie", `${COOKIE}=${tok}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`); }
function getUser(req) { const o = verify(cookies(req)[COOKIE]); return o ? { id: o.i, email: o.e, name: o.n || "" } : null; }
// For protected endpoints: returns the user, or sends 401 and returns null.
function requireUser(req, res, json) {
  const u = getUser(req); if (u) return u;
  res.statusCode = 401; res.setHeader("Content-Type", json ? "application/json; charset=utf-8" : "text/plain; charset=utf-8");
  res.end(json ? JSON.stringify({ error: "আগে লগইন করো।" }) : "আগে লগইন করো।"); return null;
}
module.exports = { sign, verify, setCookie, getUser, requireUser, COOKIE };

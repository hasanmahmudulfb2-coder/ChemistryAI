// Email + password accounts. Users live in Upstash Redis (required). Passwords are hashed with scrypt.
const crypto = require("crypto"), { promisify } = require("util"), scrypt = promisify(crypto.scrypt);
const { limit, rpipe, MSG } = require("./_lib"), { sign, setCookie, getUser } = require("./_auth");
const SESSION_DAYS = 14;
const WEAK = new Set(["12345678", "123456789", "1234567890", "password", "password1", "qwertyui", "11111111", "00000000", "iloveyou", "abcd1234", "qwerty123"]);
const J = (res, c, o) => { res.statusCode = c; res.setHeader("Content-Type", "application/json; charset=utf-8"); res.setHeader("Cache-Control", "no-store"); res.end(JSON.stringify(o)); };
const hashPw = async (pw, saltHex) => (await scrypt(pw, Buffer.from(saltHex, "hex"), 64)).toString("hex");
const eid = email => crypto.createHash("sha256").update(email).digest("hex").slice(0, 16);

module.exports = async function handler(req, res) {
  if (req.method === "GET") {
    const u = getUser(req);
    return u ? J(res, 200, { user: { name: u.name || u.email.split("@")[0], email: u.email } }) : J(res, 401, { error: "লগইন নেই" });
  }
  if (req.method !== "POST") return J(res, 405, { error: "Method not allowed" });
  const org = req.headers.origin;
  if (org) { try { if (new URL(org).host !== req.headers.host) return J(res, 403, { error: "অনুরোধটি অনুমোদিত নয়।" }); } catch { return J(res, 403, { error: "অনুরোধটি অনুমোদিত নয়।" }); } }
  let b = req.body; if (typeof b === "string") { try { b = JSON.parse(b); } catch { b = null; } }
  if (!b || typeof b !== "object") return J(res, 400, { error: "অনুরোধ ঠিক নেই।" });
  if (b.action === "logout") { setCookie(res, "", 0); return J(res, 200, { ok: true }); }
  if (b.action !== "signup" && b.action !== "login") return J(res, 400, { error: "অনুরোধ ঠিক নেই।" });
  if ((process.env.SESSION_SECRET || "").length < 24) return J(res, 503, { error: "সার্ভারের সেটআপ বাকি আছে (SESSION_SECRET)। সাইটের মালিককে জানাও।" });

  const ip = (req.headers["x-forwarded-for"] || "").split(",")[0].trim() || (req.socket && req.socket.remoteAddress) || "unknown";
  const why = await limit(ip, b.action); if (why) return J(res, 429, { error: MSG[why] });

  const email = String(b.email || "").trim().toLowerCase(), pw = String(b.password || "");
  if (email.length > 120 || !/^[^\s@]{1,64}@[^\s@]+\.[^\s@]{2,}$/.test(email)) return J(res, 400, { error: "সঠিক ইমেইল ঠিকানা লেখো।" });
  if (pw.length < 8 || pw.length > 64) return J(res, 400, { error: "পাসওয়ার্ড ৮ থেকে ৬৪ অক্ষরের হতে হবে।" });
  const key = "user:" + email, id = eid(email);

  if (b.action === "signup") {
    if (b.consent !== true) return J(res, 400, { error: "গোপনীয়তা নীতিতে সম্মতি দিতে হবে।" });
    if (WEAK.has(pw.toLowerCase()) || pw.toLowerCase() === email) return J(res, 400, { error: "এই পাসওয়ার্ডটি সহজে অনুমান করা যায়। অন্য পাসওয়ার্ড দাও।" });
    const name = String(b.name || "").trim().slice(0, 30);
    const salt = crypto.randomBytes(16).toString("hex");
    const rec = JSON.stringify({ salt, hash: await hashPw(pw, salt), name, created: new Date().toISOString() });
    const r = await rpipe([["SET", key, rec, "NX"]]);
    if (!r) return J(res, 503, { error: "ডাটাবেস সংযোগ নেই (Upstash সেটআপ বাকি)। সাইটের মালিককে জানাও।" });
    if (r[0].result !== "OK") return J(res, 409, { error: "এই ইমেইল দিয়ে আগেই অ্যাকাউন্ট খোলা হয়েছে। লগইন করো।" });
    setCookie(res, sign({ i: id, e: email, n: name, x: Math.floor(Date.now() / 1000) + SESSION_DAYS * 86400 }), SESSION_DAYS * 86400);
    return J(res, 200, { ok: true, user: { name: name || email.split("@")[0], email } });
  }

  // login
  const lk = "lf:" + id;
  const g = await rpipe([["GET", key], ["GET", lk]]);
  if (!g) return J(res, 503, { error: "ডাটাবেস সংযোগ নেই (Upstash সেটআপ বাকি)। সাইটের মালিককে জানাও।" });
  if (Number(g[1].result || 0) >= 8) return J(res, 429, { error: "অনেকবার ভুল চেষ্টা হয়েছে। ১৫ মিনিট পরে আবার চেষ্টা করো।" });
  let u = null; try { u = g[0].result ? JSON.parse(g[0].result) : null; } catch {}
  const calc = await hashPw(pw, u ? u.salt : "00".repeat(16));
  const ok = u && crypto.timingSafeEqual(Buffer.from(calc, "hex"), Buffer.from(u.hash, "hex"));
  if (!ok) { await rpipe([["INCR", lk], ["EXPIRE", lk, 900]]); return J(res, 401, { error: "ইমেইল বা পাসওয়ার্ড ঠিক নয়।" }); }
  await rpipe([["DEL", lk]]);
  setCookie(res, sign({ i: id, e: email, n: u.name || "", x: Math.floor(Date.now() / 1000) + SESSION_DAYS * 86400 }), SESSION_DAYS * 86400);
  return J(res, 200, { ok: true, user: { name: u.name || email.split("@")[0], email } });
};

// Voice fallback: turns a short recording into text with Gemini (used when the browser's own speech recognition fails).
const { requireUser } = require("./_auth");
const { limit, MSG } = require("./_lib");
const MODEL = process.env.GEMINI_MODEL || "gemini-flash-lite-latest";
const OK = ["audio/webm", "audio/mp4", "audio/ogg", "audio/mpeg", "audio/wav", "audio/aac", "audio/x-m4a", "audio/m4a"];
module.exports = async function handler(req, res) {
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  const out = (c, o) => { res.statusCode = c; res.end(JSON.stringify(o)); };
  if (req.method !== "POST") return out(405, { error: "Method not allowed" });
  if (!requireUser(req, res, true)) return;
  if (!process.env.GEMINI_API_KEY) return out(500, { error: "Server not configured" });
  let b = req.body; if (typeof b === "string") { try { b = JSON.parse(b); } catch { b = null; } }
  if (!b || typeof b.audio !== "string" || !/^[A-Za-z0-9+/=]+$/.test(b.audio) || b.audio.length > 1800000 || b.audio.length < 500) return out(400, { error: "রেকর্ডিং ঠিক নেই। ছোট করে আবার বলো।" });
  const mime = OK.includes(b.mime) ? b.mime : "audio/webm";
  const ip = (req.headers["x-forwarded-for"] || "").split(",")[0].trim() || (req.socket && req.socket.remoteAddress) || "unknown";
  const why = await limit(ip, "stt"); if (why) return out(429, { error: MSG[why] });
  try {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(MODEL)}:generateContent`, {
      method: "POST", headers: { "content-type": "application/json", "x-goog-api-key": process.env.GEMINI_API_KEY },
      body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: "এই অডিওতে একজন শিক্ষার্থী রসায়নের প্রশ্ন বলেছে। সে যা বলেছে ঠিক তা-ই লিখে দাও (বাংলা বা ইংরেজি যে ভাষায় বলেছে সেই ভাষায়; রাসায়নিক সংকেত ইউনিকোডে, যেমন H₂SO₄, NaCl)। শুধু লেখাটুকু দাও, অন্য কিছু নয়। কোনো কথা না থাকলে খালি রাখো।" }, { inlineData: { mimeType: mime, data: b.audio } }] }], generationConfig: { maxOutputTokens: 400, temperature: 0 } }),
    });
    if (!r.ok) { console.error("STT error", r.status, await r.text().catch(() => "")); return out(r.status === 429 ? 429 : 502, { error: r.status === 429 ? "এখন অনেক শিক্ষার্থী ব্যবহার করছে। একটু পরে চেষ্টা করো।" : "কথা বুঝতে পারিনি। আবার চেষ্টা করো বা লিখে প্রশ্ন করো।" }); }
    const j = await r.json();
    const t = ((j.candidates && j.candidates[0] && j.candidates[0].content && j.candidates[0].content.parts) || []).filter(p => p.text && !p.thought).map(p => p.text).join("").replace(/\s+/g, " ").trim().slice(0, 500);
    if (!t) return out(422, { error: "কোনো কথা শোনা যায়নি। আবার চেষ্টা করো।" });
    out(200, { text: t });
  } catch (e) { console.error(e); out(502, { error: "কথা বুঝতে পারিনি। আবার চেষ্টা করো বা লিখে প্রশ্ন করো।" }); }
};

// Shared helpers: rate limiting (Upstash Redis if configured, else in-memory) & Firebase Auth check.
const LIM = {
  guest: { chat: { min: 4, day: 20 }, quiz: { min: 2, day: 8 }, fb: { min: 2, day: 5 } },
  user:  { chat: { min: 15, day: 100 }, quiz: { min: 6, day: 30 }, fb: { min: 4, day: 15 } }
};
const GLOBAL = Number(process.env.GLOBAL_DAILY_LIMIT || 500);
const U = process.env.UPSTASH_REDIS_REST_URL, T = process.env.UPSTASH_REDIS_REST_TOKEN;
const mem = globalThis.__mem || (globalThis.__mem = new Map());

async function verifyUser(req) {
  const authHeader = req.headers["authorization"] || "";
  if (!authHeader.startsWith("Bearer ")) return null;
  const token = authHeader.slice(7).trim();
  const apiKey = process.env.FIREBASE_WEB_API_KEY;
  if (!token || !apiKey) return null;
  try {
    const r = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ idToken: token }),
    });
    if (!r.ok) return null;
    const j = await r.json();
    if (j.users && j.users.length > 0) {
      return {
        uid: j.users[0].localId,
        email: j.users[0].email || "",
        name: j.users[0].displayName || "শিক্ষার্থী"
      };
    }
    return null;
  } catch (e) {
    return null;
  }
}

async function incr(keys, ttl) {
  if (U && T) {
    try {
      const r = await fetch(U.replace(/\/$/, "") + "/pipeline", {
        method: "POST",
        headers: { Authorization: "Bearer " + T, "content-type": "application/json" },
        body: JSON.stringify(keys.flatMap((k, i) => [["INCR", k], ["EXPIRE", k, ttl[i]]])),
      });
      const j = await r.json();
      if (Array.isArray(j) && j.length === keys.length * 2 && j.every(x => !x.error)) return keys.map((_, i) => Number(j[i * 2].result));
      console.error("Upstash unexpected reply", JSON.stringify(j).slice(0, 200));
    } catch (e) { console.error("Upstash error", e.message); }
  }
  const now = Date.now();
  for (const [k, v] of mem) if (v.exp < now) mem.delete(k);
  return keys.map((k, i) => {
    const v = mem.get(k) || { n: 0, exp: now + ttl[i] * 1000 };
    v.n++; mem.set(k, v); return v.n;
  });
}

// returns null if allowed, else "minute" | "day" | "guest_day" | "global"
async function limit(id, kind, isLoggedIn = false) {
  const L = isLoggedIn ? LIM.user[kind] : LIM.guest[kind];
  const day = new Date().toISOString().slice(0, 10), minute = Math.floor(Date.now() / 60000);
  const n = await incr([`cm:${kind}:${id}:${minute}`, `cd:${kind}:${id}:${day}`, `cg:${day}`], [90, 90000, 90000]);
  if (n[2] > GLOBAL) return "global";
  if (n[0] > L.min) return "minute";
  if (n[1] > L.day) return isLoggedIn ? "day" : "guest_day";
  return null;
}

// run raw Redis commands (returns null if Upstash is not configured or fails)
async function rpipe(cmds) {
  if (!(U && T)) return null;
  try {
    const r = await fetch(U.replace(/\/$/, "") + "/pipeline", { method: "POST", headers: { Authorization: "Bearer " + T, "content-type": "application/json" }, body: JSON.stringify(cmds) });
    const j = await r.json();
    return Array.isArray(j) && j.every(x => !x.error) ? j : null;
  } catch (e) { return null; }
}

const GLOSSARY = "পাঠ্যবইয়ের (বাংলা সংস্করণ ২০২৬) পরিভাষা ব্যবহার করো: এসিড (অ্যাসিড নয়), ইথানয়িক এসিড, এসিড বৃষ্টি, এন্টাসিড, ক্ষার ধাতু, মৃৎক্ষার ধাতু, মুদ্রা ধাতু, অপধাতু (সিলিকন), আয়নিকরণ শক্তি, ইলেকট্রন আসক্তি, তড়িৎ ঋণাত্মকতা, মেন্ডেলিফ, ডোবেরাইনার (ত্রয়ীসূত্র), নিউল্যান্ড, ল্যাভয়সিয়ে, অষ্টক ও দুই-এর নিয়ম, সঞ্চরণশীল ইলেকট্রন, যৌগমূলক, যোজনী বা যোজ্যতা, লিমিটিং বিক্রিয়ক, উৎপাদের শতকরা পরিমাণ, তাপোৎপাদী ও তাপহারী বিক্রিয়া, জারণ সংখ্যা, জারক ও বিজারক, প্রশমন বিক্রিয়া, অধঃক্ষেপণ বিক্রিয়া, পলিমারকরণ, পানি বিশ্লেষণ, পানিযোজন, লা-শাতেলিয়ারের নীতি, তড়িৎ বিশ্লেষণ, ড্রাই সেল, লবণ সেতু, ইলেকট্রোপ্লেটিং, নিউক্লিয়ার ফিশন ও ফিউশন, আকরিকের তাপজারণ (roasting), ভস্মীকরণ (calcination), ফেনা ভাসমান পদ্ধতি, স্পর্শ পদ্ধতি (সালফিউরিক এসিড), গ্যালভানাইজিং, সাবানায়ন, জায়মান অক্সিজেন, রেকটিফাইড স্পিরিট, ফরমালিন, খর পানি ও খরতা, ব্যাপন, নিঃসরণ, উর্ধ্বপাতন, হেবার প্রক্রিয়া।";

const MSG = {
  global: "আজকের মতো সেবা সীমা শেষ। কাল আবার চেষ্টা করো।",
  minute: "তুমি অনেক দ্রুত অনুরোধ করছ। একটু অপেক্ষা করে আবার চেষ্টা করো।",
  day: "আজকের জন্য তোমার সীমা শেষ। কাল আবার চেষ্টা করো।",
  guest_day: "আজকের ফ্রি সীমা শেষ! আরও বেশি প্রশ্ন ও কুইজ দিতে উপরে 'লগইন করো' বাটনে ক্লিক করে লগইন করো।",
};

module.exports = { limit, verifyUser, rpipe, MSG, GLOSSARY };

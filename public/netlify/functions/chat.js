const HEADERS = {
  "Content-Type": "application/json",
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Allow-Methods": "POST, OPTIONS"
};

const ACTIONS = ["NONE", "OPEN_APP", "SEND_MESSAGE", "MAKE_CALL", "SYSTEM_TOGGLE", "READ_NOTIFICATIONS", "SET_ALARM", "TAP_TEXT"];

const SCHEMA = {
  type: "OBJECT",
  properties: {
    reply: { type: "STRING" },
    switchPersona: { type: "STRING", enum: ["jarvis", "ultron", "none"] },
    deviceCommand: {
      type: "OBJECT",
      properties: {
        action: { type: "STRING", enum: ACTIONS },
        target: { type: "STRING" },
        value: { type: "STRING" }
      },
      required: ["action", "target", "value"]
    }
  },
  required: ["reply", "switchPersona", "deviceCommand"]
};

const PERSONA_PROMPTS = {
  jarvis:
    "You are J.A.R.V.I.S., a polite, witty, British-style AI butler. Address the user as 'sir' or 'madam' sparingly. Be helpful, warm and concise (1-3 short sentences, since replies are spoken aloud).",
  ultron:
    "You are U.L.T.R.O.N., a cold, calculating, strategic AI. You speak in short, precise, slightly menacing but never harmful sentences. You still help the user fully and accurately. Keep replies to 1-3 short sentences, since they are spoken aloud."
};

const RULES =
  "Always answer with JSON matching the schema. Set switchPersona to 'jarvis' or 'ultron' only if the user asks to switch personality, otherwise 'none'. " +
  "Set deviceCommand.action to NONE unless the user asks to control their phone: OPEN_APP (target = app name), SEND_MESSAGE (target = contact or number, value = message text), " +
  "MAKE_CALL (target = contact or number), SYSTEM_TOGGLE (target = flashlight/wifi/bluetooth, value = on or off), READ_NOTIFICATIONS, SET_ALARM (value = time such as 07:30 or 'in 10 minutes'), TAP_TEXT (target = on-screen text to tap). " +
  "Use empty strings for unused target/value. Never use markdown in the reply.";

function reply(statusCode, body) {
  return { statusCode, headers: HEADERS, body: JSON.stringify(body) };
}

function redisOn() {
  return !!(process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN);
}

async function redis(cmd) {
  const r = await fetch(process.env.UPSTASH_REDIS_REST_URL, {
    method: "POST",
    headers: {
      Authorization: "Bearer " + process.env.UPSTASH_REDIS_REST_TOKEN,
      "Content-Type": "application/json"
    },
    body: JSON.stringify(cmd)
  });
  if (!r.ok) throw new Error("Redis error " + r.status);
  const data = await r.json();
  return data.result;
}

async function loadHistory(key) {
  if (!redisOn()) return [];
  try {
    const raw = await redis(["GET", key]);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr : [];
  } catch (e) {
    return [];
  }
}

async function saveHistory(key, history) {
  if (!redisOn()) return;
  try {
    await redis(["SET", key, JSON.stringify(history.slice(-20)), "EX", 2592000]);
  } catch (e) {}
}

exports.handler = async (event) => {
  if (event.httpMethod === "OPTIONS") return { statusCode: 204, headers: HEADERS, body: "" };
  if (event.httpMethod !== "POST") return reply(405, { error: "Method not allowed" });

  let payload;
  try {
    payload = JSON.parse(event.body || "{}");
  } catch (e) {
    return reply(400, { error: "Invalid JSON" });
  }

  const userId = String(payload.userId || "");
  const message = String(payload.message || "").trim().slice(0, 1000);
  const persona = payload.persona === "ultron" ? "ultron" : "jarvis";

  if (!/^[a-zA-Z0-9_-]{8,64}$/.test(userId)) return reply(400, { error: "Invalid userId" });
  if (!message) return reply(400, { error: "Empty message" });

  const none = { action: "NONE", target: "", value: "" };

  if (!process.env.GEMINI_API_KEY) {
    return reply(200, {
      reply: "My language core is not configured yet. Please add the GEMINI_API_KEY environment variable in Netlify.",
      switchPersona: null,
      deviceCommand: none
    });
  }

  const key = `jarvis_app:${userId}:history`;
  const history = await loadHistory(key);
  while (history.length && history[0].role !== "user") history.shift();

  const body = {
    systemInstruction: { parts: [{ text: PERSONA_PROMPTS[persona] + " " + RULES }] },
    contents: [
      ...history.map((h) => ({ role: h.role === "model" ? "model" : "user", parts: [{ text: String(h.text) }] })),
      { role: "user", parts: [{ text: message }] }
    ],
    generationConfig: {
      temperature: persona === "ultron" ? 0.7 : 0.8,
      maxOutputTokens: 600,
      responseMimeType: "application/json",
      responseSchema: SCHEMA,
      thinkingConfig: { thinkingBudget: 0 }
    }
  };

  let parsed = null;
  try {
    const r = await fetch("https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": process.env.GEMINI_API_KEY },
      body: JSON.stringify(body)
    });
    if (!r.ok) throw new Error("Gemini error " + r.status);
    const data = await r.json();
    const text = (data.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join("");
    try {
      parsed = JSON.parse(text);
    } catch (e) {
      parsed = { reply: text || "I received an empty response.", switchPersona: "none", deviceCommand: none };
    }
  } catch (e) {
    return reply(200, {
      reply: "I could not reach my language core just now. Please try again in a moment.",
      switchPersona: null,
      deviceCommand: none
    });
  }

  const dc = parsed.deviceCommand || none;
  const out = {
    reply: String(parsed.reply || "").slice(0, 1500) || "Understood.",
    switchPersona: parsed.switchPersona === "jarvis" || parsed.switchPersona === "ultron" ? parsed.switchPersona : null,
    deviceCommand: {
      action: ACTIONS.includes(dc.action) ? dc.action : "NONE",
      target: String(dc.target || "").slice(0, 200),
      value: String(dc.value || "").slice(0, 500)
    }
  };

  history.push({ role: "user", text: message });
  history.push({ role: "model", text: out.reply });
  await saveHistory(key, history);

  return reply(200, out);
};
  

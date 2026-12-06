import {
  GROK_CHAT_URL,
  GROK_DEVICE_CODE_URL,
  GROK_DEVICE_GRANT_TYPE,
  GROK_MODEL,
  GROK_OAUTH_SCOPES,
  GROK_PUBLIC_CLIENT_ID,
  GROK_REFERRER,
  GROK_TOKEN_AUTH,
  GROK_TOKEN_URL,
} from "../src/lib/grokPublic.js";
import {
  aggregateSse,
  classifyTokenResponse,
  completionText,
  redactSecret,
} from "../src/lib/grokProtocol.js";

const MAX_BODY_BYTES = 2_000_000;

function sendJson(res, status, body) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(Object.assign(new Error("too_large"), { code: "too_large" }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(Object.assign(new Error("invalid_json"), { code: "invalid_json" }));
      }
    });
    req.on("error", reject);
  });
}

function formBody(fields) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(fields)) {
    params.set(key, value);
  }
  return params;
}

async function postForm(url, fields) {
  const response = await fetch(url, {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: formBody(fields),
    signal: AbortSignal.timeout(20_000),
  });
  const text = await response.text();
  let json = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = { error: "invalid_response" };
  }
  return { status: response.status, json };
}

function upstreamError(status, text, secret) {
  let message = "Grok-Aufruf fehlgeschlagen.";
  try {
    const json = JSON.parse(text);
    const nested = json?.error?.message || json?.error_description || json?.message;
    if (typeof nested === "string") message = nested;
    else if (typeof json?.error === "string") message = json.error;
  } catch {
    if (text) message = text.slice(0, 240);
  }
  return { error: redactSecret(message, secret) || "Grok-Aufruf fehlgeschlagen." };
}

async function completeChat(accessToken, messages) {
  const headers = {
    Accept: "application/json",
    "Content-Type": "application/json",
    Authorization: `Bearer ${accessToken}`,
    "X-XAI-Token-Auth": GROK_TOKEN_AUTH,
    "x-grok-model-override": GROK_MODEL,
    "x-authenticateresponse": "authenticate-response",
  };
  const payload = { model: GROK_MODEL, messages, stream: false };
  const first = await fetch(GROK_CHAT_URL, {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(90_000),
  });
  if (first.ok) {
    return completionText(await first.json());
  }
  const errorText = await first.text();
  const wantsStream = first.status === 400 && /stream/i.test(errorText);
  if (!wantsStream) {
    const error = new Error("chat_failed");
    error.payload = upstreamError(first.status, errorText, accessToken);
    error.status = first.status || 502;
    throw error;
  }
  const streamed = await fetch(GROK_CHAT_URL, {
    method: "POST",
    headers,
    body: JSON.stringify({ ...payload, stream: true }),
    signal: AbortSignal.timeout(90_000),
  });
  const streamedText = await streamed.text();
  if (!streamed.ok) {
    const error = new Error("chat_failed");
    error.payload = upstreamError(streamed.status, streamedText, accessToken);
    error.status = streamed.status || 502;
    throw error;
  }
  return aggregateSse(streamedText);
}

async function handleDevice(res) {
  const { status, json } = await postForm(GROK_DEVICE_CODE_URL, {
    client_id: GROK_PUBLIC_CLIENT_ID,
    scope: GROK_OAUTH_SCOPES.join(" "),
    referrer: GROK_REFERRER,
  });
  if (status < 200 || status >= 300) {
    sendJson(res, status || 502, { error: "device_code_failed" });
    return;
  }
  sendJson(res, 200, {
    device_code: json.device_code,
    user_code: json.user_code,
    verification_uri: json.verification_uri,
    verification_uri_complete: json.verification_uri_complete ?? null,
    expires_in: json.expires_in,
    interval: json.interval,
  });
}

async function handleToken(body, res) {
  const grant = body?.grant;
  let fields = null;
  if (grant === "device_code" && typeof body.device_code === "string") {
    fields = {
      grant_type: GROK_DEVICE_GRANT_TYPE,
      device_code: body.device_code,
      client_id: GROK_PUBLIC_CLIENT_ID,
    };
  } else if (grant === "refresh_token" && typeof body.refresh_token === "string") {
    fields = {
      grant_type: "refresh_token",
      refresh_token: body.refresh_token,
      client_id: GROK_PUBLIC_CLIENT_ID,
    };
  }
  if (!fields) {
    sendJson(res, 400, { error: "token_request_invalid" });
    return;
  }
  const { status, json } = await postForm(GROK_TOKEN_URL, fields);
  const classified = classifyTokenResponse(status, json);
  sendJson(res, classified.status, classified.body);
}

async function handleChat(body, res) {
  const accessToken = body?.access_token;
  const messages = body?.messages;
  if (typeof accessToken !== "string" || !Array.isArray(messages) || messages.length === 0) {
    sendJson(res, 400, { error: "chat_request_invalid" });
    return;
  }
  const content = await completeChat(accessToken, messages);
  if (!content) {
    sendJson(res, 502, { error: "Leere Antwort von Grok." });
    return;
  }
  sendJson(res, 200, { content });
}

export async function grokProxyMiddleware(req, res, next) {
  const path = (req.url || "").split("?")[0];
  if (path !== "/api/grok/device" && path !== "/api/grok/token" && path !== "/api/grok/chat") {
    next();
    return;
  }
  if (req.method !== "POST") {
    sendJson(res, 405, { error: "method_not_allowed" });
    return;
  }
  try {
    const body = await readBody(req);
    if (path === "/api/grok/device") {
      await handleDevice(res);
      return;
    }
    if (path === "/api/grok/token") {
      await handleToken(body, res);
      return;
    }
    await handleChat(body, res);
  } catch (error) {
    if (error?.code === "too_large") {
      sendJson(res, 413, { error: "Anfrage ist zu groß." });
      return;
    }
    if (error?.code === "invalid_json") {
      sendJson(res, 400, { error: "Ungültiges JSON." });
      return;
    }
    if (error?.payload) {
      sendJson(res, error.status || 502, error.payload);
      return;
    }
    sendJson(res, 502, { error: "Grok-Dienst ist nicht erreichbar." });
  }
}

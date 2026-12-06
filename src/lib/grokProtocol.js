import { GROK_ALLOWED_VERIFICATION_HOSTS } from "./grokPublic.js";

const PENDING_ERRORS = new Set(["authorization_pending", "slow_down"]);

export function safeVerificationUrl(uri) {
  if (typeof uri !== "string" || uri.length === 0 || uri.length > 2000) return null;
  let url;
  try {
    url = new URL(uri);
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  if (!GROK_ALLOWED_VERIFICATION_HOSTS.includes(url.hostname)) return null;
  return url.toString();
}

export function isUserCode(value) {
  return typeof value === "string" && /^[A-Za-z0-9-]{4,32}$/.test(value);
}

export function emailFromIdToken(idToken) {
  if (typeof idToken !== "string") return null;
  const parts = idToken.split(".");
  if (parts.length < 2) return null;
  try {
    const padded = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padLength = (4 - (padded.length % 4)) % 4;
    const binary = atob(padded + "=".repeat(padLength));
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    const payload = JSON.parse(new TextDecoder().decode(bytes));
    return typeof payload.email === "string" && payload.email.includes("@") ? payload.email : null;
  } catch {
    return null;
  }
}

export function classifyTokenResponse(status, body) {
  const record = body && typeof body === "object" ? body : {};
  if (typeof record.access_token === "string" && record.access_token.length > 0) {
    return {
      kind: "ok",
      status: 200,
      body: {
        access_token: record.access_token,
        refresh_token: typeof record.refresh_token === "string" ? record.refresh_token : null,
        expires_in: typeof record.expires_in === "number" ? record.expires_in : 3600,
        id_token: typeof record.id_token === "string" ? record.id_token : null,
      },
    };
  }
  const error = typeof record.error === "string" ? record.error : "token_error";
  if (PENDING_ERRORS.has(error)) {
    return { kind: error, status: 200, body: { error } };
  }
  const description = typeof record.error_description === "string" ? record.error_description : undefined;
  return {
    kind: "error",
    status: status >= 400 ? status : 400,
    body: description ? { error, error_description: description } : { error },
  };
}

export function buildGrokMessages({ prompt, response_json_schema, file_urls }) {
  const messages = [];
  if (response_json_schema) {
    messages.push({
      role: "system",
      content: `Antworte ausschließlich mit gültigem JSON, das zu diesem Schema passt: ${JSON.stringify(response_json_schema)}`,
    });
  } else {
    messages.push({
      role: "system",
      content: "Du bist ein juristischer KI-Assistent für Rechtsanwälte.",
    });
  }
  let content = typeof prompt === "string" ? prompt : JSON.stringify(prompt ?? "");
  if (Array.isArray(file_urls) && file_urls.length > 0) {
    const links = file_urls.filter((url) => typeof url === "string").join("\n");
    content += `\n\n[Hinweis: ${file_urls.length} Datei-URL(s) wurden übergeben und können hier nicht als Anhang gelesen werden.]\n${links}`;
  }
  messages.push({ role: "user", content });
  return messages;
}

export function completionText(data) {
  if (!data || typeof data !== "object") return "";
  const choice = Array.isArray(data.choices) ? data.choices[0] : undefined;
  if (typeof choice?.message?.content === "string") return choice.message.content;
  if (typeof choice?.delta?.content === "string") return choice.delta.content;
  if (typeof choice?.text === "string") return choice.text;
  if (typeof data.output_text === "string") return data.output_text;
  if (!Array.isArray(data.output)) return "";
  return data.output.map((part) => {
    if (typeof part === "string") return part;
    if (typeof part?.content === "string") return part.content;
    if (!Array.isArray(part?.content)) return "";
    return part.content.map((item) => (typeof item?.text === "string" ? item.text : "")).join("");
  }).join("");
}

export function aggregateSse(body) {
  let text = "";
  for (const line of body.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("data:")) continue;
    const payload = trimmed.slice(5).trim();
    if (!payload || payload === "[DONE]") continue;
    try {
      text += completionText(JSON.parse(payload));
    } catch {
      // unvollständige SSE-Zeile
    }
  }
  return text;
}

export function parseModelText(raw, wantsJson) {
  if (!wantsJson) return raw;
  const cleaned = String(raw).replace(/```json\n?/g, "").replace(/```\n?/g, "").trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const match = cleaned.match(/\{[\s\S]*\}/);
    if (!match) {
      throw new Error("Grok hat kein gültiges JSON geliefert.");
    }
    return JSON.parse(match[0]);
  }
}

export function tokenErrorMessage(error, description) {
  if (error === "access_denied" || error === "authorization_denied") {
    return "Die Anmeldung wurde abgelehnt.";
  }
  if (error === "expired_token") {
    return "Der Code ist abgelaufen. Bitte erneut mit Grok anmelden.";
  }
  if (typeof description === "string" && description.length > 0 && description.length < 240) {
    return description;
  }
  return "Die Anmeldung bei Grok ist fehlgeschlagen.";
}

export function redactSecret(text, secret) {
  if (typeof text !== "string") return "";
  if (typeof secret !== "string" || secret.length < 8) return text.slice(0, 500);
  return text.split(secret).join("[redacted]").slice(0, 500);
}

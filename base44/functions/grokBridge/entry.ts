import { createClientFromRequest } from "npm:@base44/sdk@0.8.25";

const ISSUER = "https://auth.x.ai";
const DEVICE_CODE_URL = `${ISSUER}/oauth2/device/code`;
const TOKEN_URL = `${ISSUER}/oauth2/token`;
const PUBLIC_CLIENT_ID = "b1a00492-073a-47ea-816f-4c329264a828";
const SCOPES = [
  "openid",
  "profile",
  "email",
  "offline_access",
  "grok-cli:access",
  "api:access",
  "conversations:read",
  "conversations:write",
  "workspaces:read",
  "workspaces:write",
].join(" ");
const DEVICE_GRANT = "urn:ietf:params:oauth:grant-type:device_code";
const CHAT_URL = "https://cli-chat-proxy.grok.com/v1/chat/completions";
const MODEL = "grok-build";

type BridgeOp = "device" | "token" | "chat";

Deno.serve(async (req) => {
  if (req.method !== "POST") {
    return Response.json({ error: "method_not_allowed" }, { status: 405 });
  }
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me();
    if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });

    const body = await req.json();
    const op = body?.op;
    if (!isBridgeOp(op)) {
      return Response.json({ error: "Unbekannte Operation." }, { status: 400 });
    }
    switch (op) {
      case "device":
        return await startDevice();
      case "token":
        return await exchangeToken(body);
      case "chat":
        return await forwardChat(body);
      default: {
        const unknown: never = op;
        return Response.json({ error: `Unbekannte Operation: ${String(unknown)}` }, { status: 400 });
      }
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : "Grok-Dienst ist nicht erreichbar.";
    return Response.json({ error: message }, { status: 502 });
  }
});

function isBridgeOp(value: unknown): value is BridgeOp {
  return value === "device" || value === "token" || value === "chat";
}

async function postForm(url: string, fields: Record<string, string>) {
  const response = await fetch(url, {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams(fields),
  });
  const text = await response.text();
  let json: Record<string, unknown> = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = { error: "invalid_response" };
  }
  return { status: response.status, json };
}

async function startDevice() {
  const { status, json } = await postForm(DEVICE_CODE_URL, {
    client_id: PUBLIC_CLIENT_ID,
    scope: SCOPES,
    referrer: "grok-build",
  });
  if (status < 200 || status >= 300) {
    return Response.json({ error: "device_code_failed" }, { status: status || 502 });
  }
  return Response.json({
    device_code: json.device_code,
    user_code: json.user_code,
    verification_uri: json.verification_uri,
    verification_uri_complete: json.verification_uri_complete ?? null,
    expires_in: json.expires_in,
    interval: json.interval,
  });
}

async function exchangeToken(body: { grant?: string; device_code?: string; refresh_token?: string }) {
  let fields: Record<string, string> | null = null;
  if (body.grant === "device_code" && typeof body.device_code === "string") {
    fields = {
      grant_type: DEVICE_GRANT,
      device_code: body.device_code,
      client_id: PUBLIC_CLIENT_ID,
    };
  } else if (body.grant === "refresh_token" && typeof body.refresh_token === "string") {
    fields = {
      grant_type: "refresh_token",
      refresh_token: body.refresh_token,
      client_id: PUBLIC_CLIENT_ID,
    };
  }
  if (!fields) return Response.json({ error: "token_request_invalid" }, { status: 400 });

  const { status, json } = await postForm(TOKEN_URL, fields);
  if (typeof json.access_token === "string") {
    return Response.json({
      access_token: json.access_token,
      refresh_token: typeof json.refresh_token === "string" ? json.refresh_token : null,
      expires_in: typeof json.expires_in === "number" ? json.expires_in : 3600,
      id_token: typeof json.id_token === "string" ? json.id_token : null,
    });
  }
  const error = typeof json.error === "string" ? json.error : "token_error";
  if (error === "authorization_pending" || error === "slow_down") {
    return Response.json({ error });
  }
  return Response.json(
    {
      error,
      error_description: typeof json.error_description === "string" ? json.error_description : undefined,
    },
    { status: status >= 400 ? status : 400 },
  );
}

async function forwardChat(body: { access_token?: string; messages?: unknown }) {
  if (typeof body.access_token !== "string" || !Array.isArray(body.messages) || body.messages.length === 0) {
    return Response.json({ error: "chat_request_invalid" }, { status: 400 });
  }
  const response = await fetch(CHAT_URL, {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      Authorization: `Bearer ${body.access_token}`,
      "X-XAI-Token-Auth": "xai-grok-cli",
      "x-grok-model-override": MODEL,
      "x-authenticateresponse": "authenticate-response",
    },
    body: JSON.stringify({
      model: MODEL,
      messages: body.messages,
      stream: false,
    }),
  });
  const text = await response.text();
  if (!response.ok) {
    return Response.json({ error: safeChatError(text, body.access_token) }, { status: response.status || 502 });
  }
  let content = "";
  try {
    const data = JSON.parse(text);
    content = data?.choices?.[0]?.message?.content || "";
  } catch {
    content = "";
  }
  if (!content) return Response.json({ error: "Leere Antwort von Grok." }, { status: 502 });
  return Response.json({ content });
}

function safeChatError(text: string, secret: string) {
  const clipped = text.replaceAll(secret, "[redacted]").slice(0, 240);
  try {
    const json = JSON.parse(text);
    const message = json?.error?.message || json?.error_description || json?.error;
    if (typeof message === "string") return message.replaceAll(secret, "[redacted]");
  } catch {
    // Rohtext bleibt gekürzt.
  }
  return clipped || "Grok-Aufruf fehlgeschlagen.";
}

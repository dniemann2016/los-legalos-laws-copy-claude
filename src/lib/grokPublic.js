/**
 * Öffentliche OAuth-Daten des Grok-CLI (kein API-Key, kein Geheimnis).
 * Quelle: xai-org/grok-build, crates/codegen/xai-grok-login (öffentlicher Client).
 * Der Client hat kein Client-Secret; die Anmeldung läuft als Gerätecode.
 */

export const GROK_OAUTH_ISSUER = "https://auth.x.ai";
export const GROK_DEVICE_CODE_URL = `${GROK_OAUTH_ISSUER}/oauth2/device/code`;
export const GROK_TOKEN_URL = `${GROK_OAUTH_ISSUER}/oauth2/token`;

/** Öffentliche Client-ID der Grok-CLI. Kein API-Key. */
export const GROK_PUBLIC_CLIENT_ID = "b1a00492-073a-47ea-816f-4c329264a828";

/** Dieselben Scopes, die die Grok-CLI für den xAI-OAuth2-Client anfordert. */
export const GROK_OAUTH_SCOPES = [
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
];

export const GROK_DEVICE_GRANT_TYPE = "urn:ietf:params:oauth:grant-type:device_code";
export const GROK_REFERRER = "grok-build";

/** Abo-Volumen der Grok-CLI, nicht die API-Key-Abrechnung auf api.x.ai. */
export const GROK_CHAT_URL = "https://cli-chat-proxy.grok.com/v1/chat/completions";
export const GROK_MODEL = "grok-build";
export const GROK_TOKEN_AUTH = "xai-grok-cli";

export const GROK_ALLOWED_VERIFICATION_HOSTS = ["accounts.x.ai", "auth.x.ai"];

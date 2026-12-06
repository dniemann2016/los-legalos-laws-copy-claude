import { base44 } from "@/api/base44Client";
import {
  buildGrokMessages,
  emailFromIdToken,
  isUserCode,
  parseModelText,
  safeVerificationUrl,
  tokenErrorMessage,
} from "@/lib/grokProtocol";

const STORAGE_KEY = "lexara.grok.session";
const SESSION_EVENT = "lexara-grok-session";
const EXPIRY_SKEW_MS = 60_000;

let refreshInFlight = null;

function notify() {
  window.dispatchEvent(new Event(SESSION_EVENT));
}

function readSession() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    if (typeof parsed.access_token !== "string" && typeof parsed.refresh_token !== "string") return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeSession(session) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
  notify();
}

export function grokSessionView() {
  const session = readSession();
  if (!session) return { signedIn: false, email: null };
  return {
    signedIn: true,
    email: typeof session.email === "string" ? session.email : null,
  };
}

export function hasGrokSession() {
  return grokSessionView().signedIn;
}

export function subscribeGrokSession(listener) {
  const onChange = () => listener(grokSessionView());
  window.addEventListener(SESSION_EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(SESSION_EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

export function signOutGrok() {
  localStorage.removeItem(STORAGE_KEY);
  notify();
}

function storeTokenResponse(data) {
  if (!data?.access_token) {
    throw new Error(tokenErrorMessage(data?.error, data?.error_description));
  }
  const previous = readSession();
  writeSession({
    access_token: data.access_token,
    refresh_token: data.refresh_token || previous?.refresh_token || null,
    expires_at: Date.now() + (Number(data.expires_in) || 3600) * 1000,
    email: emailFromIdToken(data.id_token) || previous?.email || null,
  });
}

async function postJson(url, body, signal) {
  const response = await fetch(url, {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
    signal,
  });
  const type = response.headers.get("content-type") || "";
  if (response.status === 404 || !type.includes("json")) return null;
  const data = await response.json();
  return { status: response.status, data };
}

async function postProxy(path, body, signal) {
  try {
    return await postJson(`/api/grok/${path}`, body, signal);
  } catch (error) {
    if (error?.name === "AbortError") throw error;
    return null;
  }
}

async function postFunction(path, body) {
  const op = path === "device" ? "device" : path === "token" ? "token" : "chat";
  const result = await base44.functions.invoke("grokBridge", { op, ...body });
  const data = result && typeof result === "object" && result.data && !result.error && !result.access_token && !result.user_code && !result.content
    ? result.data
    : result;
  return { status: data?.error ? 400 : 200, data };
}

async function postGrok(path, body, signal) {
  const proxied = await postProxy(path, body, signal);
  if (proxied) return proxied;
  try {
    return await postFunction(path, body);
  } catch (error) {
    const message = String(error?.message || "");
    if (/401|unauthorized|not authenticated|auth/i.test(message)) {
      throw new Error("Bitte zuerst im Konto der App anmelden. Die Grok-Anmeldung steht danach in der Leiste.");
    }
    throw new Error(message || "Grok-Anmeldung ist nicht erreichbar.");
  }
}

export async function requestDeviceCode(signal) {
  const result = await postGrok("device", {}, signal);
  const data = result?.data || {};
  const verificationUrl = safeVerificationUrl(data.verification_uri_complete) || safeVerificationUrl(data.verification_uri);
  if (!verificationUrl || !isUserCode(data.user_code) || typeof data.device_code !== "string") {
    throw new Error("Der Gerätecode von xAI ist ungültig.");
  }
  return {
    deviceCode: data.device_code,
    userCode: data.user_code,
    verificationUrl,
    expiresIn: Number(data.expires_in) || 600,
    interval: Math.max(1, Number(data.interval) || 5),
  };
}

export async function pollDeviceLogin(device, signal) {
  const deadline = Date.now() + Math.max(device.expiresIn, 60) * 1000;
  let intervalMs = device.interval * 1000;
  while (Date.now() < deadline) {
    await delay(intervalMs, signal);
    const result = await postGrok("token", { grant: "device_code", device_code: device.deviceCode }, signal);
    const data = result?.data || {};
    if (data.access_token) {
      storeTokenResponse(data);
      return grokSessionView();
    }
    if (data.error === "authorization_pending") continue;
    if (data.error === "slow_down") {
      intervalMs = Math.min(intervalMs + 5000, 30_000);
      continue;
    }
    throw new Error(tokenErrorMessage(data.error, data.error_description));
  }
  throw new Error("Der Code ist abgelaufen. Bitte erneut mit Grok anmelden.");
}

async function refreshSession(session) {
  if (!session?.refresh_token) {
    signOutGrok();
    throw new Error("Die Grok-Anmeldung ist abgelaufen. Bitte erneut mit Grok anmelden.");
  }
  const result = await postGrok("token", { grant: "refresh_token", refresh_token: session.refresh_token });
  const data = result?.data || {};
  if (!data.access_token) {
    signOutGrok();
    throw new Error(tokenErrorMessage(data.error, data.error_description));
  }
  storeTokenResponse(data);
  return readSession();
}

export async function getGrokAccessToken() {
  const session = readSession();
  if (!session?.access_token) {
    throw new Error("Bitte mit Grok anmelden.");
  }
  if (session.expires_at && session.expires_at - EXPIRY_SKEW_MS > Date.now()) {
    return session.access_token;
  }
  if (!refreshInFlight) {
    refreshInFlight = refreshSession(session).finally(() => {
      refreshInFlight = null;
    });
  }
  const refreshed = await refreshInFlight;
  return refreshed.access_token;
}

export async function invokeWithGrokVolume(params) {
  const accessToken = await getGrokAccessToken();
  const messages = buildGrokMessages(params || {});
  const result = await postGrok("chat", { access_token: accessToken, messages });
  const content = result?.data?.content;
  if (typeof content !== "string" || content.length === 0) {
    const reason = result?.data?.error;
    throw new Error(typeof reason === "string" ? reason : "Grok hat keine Antwort geliefert.");
  }
  return parseModelText(content, Boolean(params?.response_json_schema));
}

function delay(ms, signal) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      const error = new Error("aborted");
      error.name = "AbortError";
      reject(error);
    };
    if (signal?.aborted) {
      onAbort();
      return;
    }
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

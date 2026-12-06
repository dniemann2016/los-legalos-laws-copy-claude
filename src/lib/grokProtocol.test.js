import assert from "node:assert/strict";
import test from "node:test";
import {
  aggregateSse,
  classifyTokenResponse,
  completionText,
  emailFromIdToken,
  isUserCode,
  parseModelText,
  redactSecret,
  safeVerificationUrl,
} from "./grokProtocol.js";

test("akzeptiert nur die xAI-Bestätigungsseiten", () => {
  assert.equal(
    safeVerificationUrl("https://accounts.x.ai/oauth2/device?user_code=ABCD-EFGH"),
    "https://accounts.x.ai/oauth2/device?user_code=ABCD-EFGH",
  );
  assert.equal(safeVerificationUrl("https://auth.x.ai/oauth2/device"), "https://auth.x.ai/oauth2/device");
  assert.equal(safeVerificationUrl("http://accounts.x.ai/oauth2/device"), null);
  assert.equal(safeVerificationUrl("https://evil.example/oauth2/device"), null);
  assert.equal(safeVerificationUrl("javascript:alert(1)"), null);
});

test("prüft das Format des Nutzer-Codes", () => {
  assert.equal(isUserCode("3KVV-Z5SV"), true);
  assert.equal(isUserCode("abc"), false);
  assert.equal(isUserCode("code mit leerzeichen"), false);
});

test("liest die E-Mail aus einem ID-Token, ohne es zu speichern", () => {
  const payload = Buffer.from(JSON.stringify({ email: "felix@example.com" })).toString("base64url");
  assert.equal(emailFromIdToken(`aaa.${payload}.sig`), "felix@example.com");
  assert.equal(emailFromIdToken("kein-jwt"), null);
});

test("unterscheidet Token, Warten und Fehler", () => {
  const ok = classifyTokenResponse(200, {
    access_token: "access",
    refresh_token: "refresh",
    expires_in: 120,
    id_token: "id",
    extra: "weg",
  });
  assert.equal(ok.kind, "ok");
  assert.equal(ok.body.extra, undefined);
  assert.deepEqual(classifyTokenResponse(400, { error: "authorization_pending" }).body, {
    error: "authorization_pending",
  });
  assert.equal(classifyTokenResponse(400, { error: "access_denied" }).status, 400);
});

test("liest Chat- und SSE-Antworten", () => {
  assert.equal(completionText({ choices: [{ message: { content: "Hallo" } }] }), "Hallo");
  const sse = [
    'data: {"choices":[{"delta":{"content":"Hal"}}]}',
    'data: {"choices":[{"delta":{"content":"lo"}}]}',
    "data: [DONE]",
  ].join("\n");
  assert.equal(aggregateSse(sse), "Hallo");
});

test("parst JSON aus der Modellantwort und entfernt Geheimnisse aus Fehlern", () => {
  assert.deepEqual(parseModelText('```json\n{"ok":true}\n```', true), { ok: true });
  assert.equal(parseModelText("nur text", false), "nur text");
  assert.equal(redactSecret("token super-secret-value leaked", "super-secret-value"), "token [redacted] leaked");
});

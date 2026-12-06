import { useCallback, useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  grokSessionView,
  pollDeviceLogin,
  requestDeviceCode,
  signOutGrok,
  subscribeGrokSession,
} from "@/lib/grokAuth";

export default function GrokAnmeldung({ appearance = "toolbar" }) {
  const [session, setSession] = useState(() => grokSessionView());
  const [open, setOpen] = useState(false);
  const closeDialog = useCallback(() => setOpen(false), []);

  useEffect(() => subscribeGrokSession(setSession), []);

  if (session.signedIn) {
    return (
      <div className={appearance === "login" ? "mb-6 flex flex-col gap-2" : "flex items-center gap-2"}>
        <span
          className={appearance === "login" ? "text-sm text-foreground" : undefined}
          style={appearance === "toolbar" ? { fontSize: 12, fontWeight: 600, color: "#17803D", whiteSpace: "nowrap", maxWidth: 220, overflow: "hidden", textOverflow: "ellipsis" } : undefined}
        >
          Mit Grok angemeldet{session.email ? ` · ${session.email}` : ""}
        </span>
        <button
          type="button"
          onClick={signOutGrok}
          className={appearance === "login" ? "text-sm text-muted-foreground underline" : undefined}
          style={appearance === "toolbar" ? toolbarSecondaryStyle : undefined}
        >
          Grok abmelden
        </button>
      </div>
    );
  }

  return (
    <>
      {appearance === "login" ? (
        <Button type="button" variant="outline" className="w-full h-12 text-sm font-medium mb-6" onClick={() => setOpen(true)}>
          Mit Grok anmelden
        </Button>
      ) : (
        <button type="button" onClick={() => setOpen(true)} style={toolbarPrimaryStyle}>
          Mit Grok anmelden
        </button>
      )}
      {open && <GrokDeviceDialog onClose={closeDialog} />}
    </>
  );
}

function GrokDeviceDialog({ onClose }) {
  const [phase, setPhase] = useState("loading");
  const [device, setDevice] = useState(null);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    setPhase("loading");
    setError("");
    setDevice(null);
    (async () => {
      try {
        const nextDevice = await requestDeviceCode(controller.signal);
        if (!active) return;
        setDevice(nextDevice);
        setPhase("waiting");
        await pollDeviceLogin(nextDevice, controller.signal);
        if (!active) return;
        onClose();
      } catch (err) {
        if (!active || err?.name === "AbortError") return;
        setPhase("error");
        setError(err?.message || "Die Anmeldung bei Grok ist fehlgeschlagen.");
      }
    })();
    return () => {
      active = false;
      controller.abort();
    };
  }, [onClose]);

  useEffect(() => {
    const onKey = (event) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const copyCode = async () => {
    if (!device?.userCode) return;
    try {
      await navigator.clipboard.writeText(device.userCode);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[200] flex items-center justify-center bg-black/50 px-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="grok-login-title"
        className="w-full max-w-md rounded-2xl border border-border bg-card p-6 shadow-xl"
        onClick={(event) => event.stopPropagation()}
      >
        <h2 id="grok-login-title" className="text-lg font-semibold text-foreground">
          Mit Grok anmelden
        </h2>
        <p className="mt-2 text-sm text-muted-foreground">
          Bestätigen Sie den Code bei xAI. Danach nutzen die KI-Aufrufe dieses Grok-Volumen.
        </p>

        {phase === "loading" && (
          <p className="mt-6 flex items-center gap-2 text-sm text-foreground">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            Code wird geholt …
          </p>
        )}

        {device && phase !== "error" && (
          <div className="mt-6 space-y-4">
            <div className="rounded-xl bg-muted px-4 py-3 text-center">
              <p className="text-xs uppercase tracking-wide text-muted-foreground">Ihr Code</p>
              <p className="mt-1 font-mono text-2xl font-semibold tracking-widest text-foreground">{device.userCode}</p>
            </div>
            <div className="flex flex-col gap-2 sm:flex-row">
              <a
                className="inline-flex h-10 flex-1 items-center justify-center rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground"
                href={device.verificationUrl}
                target="_blank"
                rel="noopener noreferrer"
              >
                Bei accounts.x.ai bestätigen
              </a>
              <button type="button" className="h-10 flex-1 rounded-md border border-border text-sm" onClick={copyCode}>
                {copied ? "Kopiert" : "Code kopieren"}
              </button>
            </div>
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              Warte auf die Bestätigung …
            </p>
          </div>
        )}

        {phase === "error" && (
          <p className="mt-6 text-sm text-destructive" role="alert">
            {error}
          </p>
        )}

        <div className="mt-6 flex justify-end">
          <button type="button" className="text-sm text-muted-foreground underline" onClick={onClose}>
            Schließen
          </button>
        </div>
      </div>
    </div>
  );
}

const toolbarPrimaryStyle = {
  flexShrink: 0,
  padding: "5px 10px",
  borderRadius: 8,
  border: "1px solid rgba(29,185,84,0.35)",
  background: "rgba(29,185,84,0.12)",
  color: "#17803D",
  fontSize: 12,
  fontWeight: 600,
  cursor: "pointer",
  whiteSpace: "nowrap",
};

const toolbarSecondaryStyle = {
  flexShrink: 0,
  padding: "5px 8px",
  borderRadius: 8,
  border: "1px solid rgba(0,0,0,0.08)",
  background: "transparent",
  color: "#6b7280",
  fontSize: 12,
  cursor: "pointer",
  whiteSpace: "nowrap",
};

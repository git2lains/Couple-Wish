import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate, Navigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { Copy, Check, RefreshCw, ShieldOff } from "lucide-react";
import { useTranslation } from "react-i18next";
import { LanguageToggle } from "../components/LanguageToggle";
import { apiFetch } from "../lib/api";

export default function Setup() {
  const { appUser, token, refreshUser } = useAuth();
  const [pairingCode, setPairingCode] = useState<string | null>(null);
  const [expiresAt, setExpiresAt] = useState<string | null>(null);
  const [partnerCode, setPartnerCode] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [copied, setCopied] = useState(false);
  const [codeLoading, setCodeLoading] = useState(false);
  const [loading, setLoading] = useState(false);
  const navigate = useNavigate();
  const { t } = useTranslation();

  // The pairing code is requested once per session. The ref keeps React's
  // StrictMode double effect invocation from firing the request twice.
  const requestedForRef = useRef<string | null>(null);

  const requestPairingCode = useCallback(async () => {
    if (!token) return;
    setCodeLoading(true);
    try {
      const res = await apiFetch('/api/users/pair/request', {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${token}` },
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data && data.code) {
        setPairingCode(data.code);
        setExpiresAt(data.expiresAt || null);
        setError("");
      } else {
        setPairingCode(null);
        setExpiresAt(null);
        setError((data && data.error) || t("pairing_code_failed"));
      }
    } catch (err: any) {
      setPairingCode(null);
      setExpiresAt(null);
      setError(err?.message || t("pairing_code_failed"));
    } finally {
      setCodeLoading(false);
    }
  }, [token, t]);

  useEffect(() => {
    if (!token) return;
    if (requestedForRef.current === token) return;
    requestedForRef.current = token;
    requestPairingCode();
  }, [token, requestPairingCode]);

  if (appUser?.partnerId) {
    return <Navigate to="/" replace />;
  }

  const handleCopy = () => {
    if (!pairingCode) return;
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(pairingCode).then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      }).catch(() => fallbackCopy(pairingCode));
    } else {
      fallbackCopy(pairingCode);
    }
  };

  const fallbackCopy = (text: string) => {
    const textArea = document.createElement("textarea");
    textArea.value = text;
    textArea.style.position = "fixed";
    textArea.style.left = "-999999px";
    textArea.style.top = "-999999px";
    document.body.appendChild(textArea);
    textArea.focus();
    textArea.select();
    try {
      document.execCommand('copy');
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Copying is a convenience only - never surface the code in the console.
    }
    document.body.removeChild(textArea);
  };

  const handleRegenerate = async () => {
    setNotice("");
    await requestPairingCode();
  };

  const handleCancel = async () => {
    if (!token) return;
    try {
      const res = await apiFetch('/api/users/pair/cancel', {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${token}` },
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setPairingCode(null);
        setExpiresAt(null);
        setError("");
        setNotice(t("pairing_code_cancelled"));
      } else {
        setError((data && data.error) || t("error"));
      }
    } catch (err: any) {
      setError(err?.message || t("error"));
    }
  };

  const handleLink = async (e: React.FormEvent) => {
    e.preventDefault();
    const code = partnerCode.trim();
    if (!code) return;
    if (pairingCode && code.toUpperCase() === pairingCode.toUpperCase()) {
      setError(t("cannot_pair_self") || "You cannot pair with yourself.");
      return;
    }

    setLoading(true);
    setError("");
    setNotice("");

    try {
      const res = await apiFetch('/api/users/pair/accept', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({ code })
      });
      const data = await res.json().catch(() => ({}));

      if (res.ok && data && (data.success === true || data.partnerId)) {
        await refreshUser();
        navigate("/");
      } else {
        setError((data && data.error) || t("pairing_failed"));
      }
    } catch (err: any) {
      setError(err?.message || t("pairing_failed"));
    } finally {
      setLoading(false);
    }
  };

  const expiryTime = expiresAt ? formatExpiryTime(expiresAt) : null;

  return (
    <div className="min-h-screen flex items-center justify-center bg-sand-50 px-4 py-8 pt-safe pb-safe font-sans relative">
      <LanguageToggle />
      <div className="bg-white p-6 sm:p-8 border border-sand-200 rounded-3xl shadow-sm w-full max-w-md">
        <div className="flex flex-col items-center mb-8 text-center">
          <div className="w-16 h-16 bg-tan-500 rounded-full flex items-center justify-center text-white font-serif italic text-3xl mb-4">
            W
          </div>
          <h1 className="text-2xl font-serif font-bold text-brown-800">{t("setup_title")}</h1>
          <p className="text-sand-700 text-sm mt-2">{t("setup_desc")}</p>
        </div>

        {error && <div className="bg-red-50 text-red-600 text-[11px] p-3 rounded-xl mb-4 uppercase tracking-wider font-bold">{error}</div>}
        {notice && <div className="bg-green-50 text-green-600 text-[11px] p-3 rounded-xl mb-4 uppercase tracking-wider font-bold">{notice}</div>}

        <div className="mb-6 p-6 bg-sand-50 rounded-2xl border border-sand-200 text-center relative overflow-hidden group">
          <p className="text-[10px] uppercase tracking-widest font-bold text-sand-700 mb-2">{t("your_code")}</p>
          <div className="flex items-center justify-center gap-2 relative z-10">
            <code
              title={t("pairing_code")}
              aria-label={t("pairing_code")}
              className="text-xl md:text-2xl font-mono font-bold tracking-[0.3em] text-brown-900 bg-white px-4 py-3 rounded shadow-sm border border-sand-200 break-all select-all"
            >
              {codeLoading && !pairingCode ? t("loading") : (pairingCode || "--------")}
            </code>
            <button
              onClick={handleCopy}
              disabled={!pairingCode}
              className="p-2 text-sand-700 hover:text-brown-800 disabled:opacity-40 transition-colors bg-white rounded shadow-sm border border-sand-200 shrink-0"
              title={t("copy")}
            >
              {copied ? <Check className="w-4 h-4 text-green-500" /> : <Copy className="w-4 h-4" />}
            </button>
          </div>
          <p className="mt-3 text-[11px] text-sand-700">{t("pairing_code_expires")}</p>
          {expiryTime && <p className="mt-1 text-[11px] text-sand-700">{t("pairing_code_expires_at", { time: expiryTime })}</p>}
          <p className="mt-2 text-[11px] text-sand-700 font-medium">{t("pairing_code_sent")}</p>

          <div className="mt-4 flex items-center justify-center gap-3">
            <button
              type="button"
              onClick={handleRegenerate}
              disabled={codeLoading}
              className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-brown-800 hover:text-brown-900 disabled:opacity-50 transition-colors"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${codeLoading ? "animate-spin" : ""}`} />
              {pairingCode ? t("regenerate_code") : t("generate_code")}
            </button>
            {pairingCode && (
              <button
                type="button"
                onClick={handleCancel}
                className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-sand-700 hover:text-red-500 transition-colors"
              >
                <ShieldOff className="w-3.5 h-3.5" />
                {t("cancel_pairing_code")}
              </button>
            )}
          </div>
        </div>

        {appUser?.uid && (
          <p className="mb-6 text-center text-[11px] text-sand-700">
            {t("your_user_id")}: <span className="font-mono select-all break-all">{appUser.uid}</span>
          </p>
        )}

        <form onSubmit={handleLink} className="space-y-4">
          <div>
            <label className="block text-[10px] font-bold uppercase tracking-widest text-sand-700 mb-1">
              {t("partner_code")}
            </label>
            <input
              type="text"
              required
              autoCapitalize="characters"
              autoComplete="off"
              spellCheck={false}
              placeholder={t("pairing_code_placeholder") || "Paste code here"}
              className="w-full px-4 py-3 bg-sand-50 border border-sand-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-brown-800 transition-shadow text-center font-mono tracking-widest"
              value={partnerCode}
              onChange={(e) => setPartnerCode(e.target.value)}
            />
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full bg-brown-800 hover:bg-brown-900 disabled:opacity-50 disabled:cursor-not-allowed text-white font-medium py-3 rounded-xl transition-colors mt-2"
          >
            {loading ? t("pairing") : t("connect")}
          </button>
        </form>
      </div>
    </div>
  );
}

function formatExpiryTime(value: string): string | null {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  try {
    return date.toLocaleTimeString();
  } catch {
    return null;
  }
}

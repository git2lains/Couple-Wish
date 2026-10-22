import { useState, useRef } from "react";
import { useNavigate, Navigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { Copy, Check, HeartHandshake } from "lucide-react";
import { useTranslation } from "react-i18next";
import { LanguageToggle } from "../components/LanguageToggle";
import { apiFetch } from "../lib/api";

export default function Setup() {
  const { appUser, token, refreshUser } = useAuth();
  const [partnerUid, setPartnerUid] = useState("");
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const [loading, setLoading] = useState(false);
  const navigate = useNavigate();
  const { t } = useTranslation();

  if (appUser?.partnerId) {
    return <Navigate to="/" replace />;
  }

  const handleCopy = () => {
    if (appUser?.uid) {
      if (navigator.clipboard && window.isSecureContext) {
        navigator.clipboard.writeText(appUser.uid).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 2000);
        }).catch(() => fallbackCopy(appUser.uid));
      } else {
        fallbackCopy(appUser.uid);
      }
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
    } catch (err) {
      console.error('Fallback: Oops, unable to copy', err);
    }
    document.body.removeChild(textArea);
  };

  const handleLink = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!partnerUid.trim()) return;
    if (partnerUid.trim() === appUser?.uid) {
      setError(t("cannot_pair_self") || "You cannot pair with yourself.");
      return;
    }

    setLoading(true);
    setError("");

    try {
      const res = await apiFetch('/api/users/pair', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({ partnerUid: partnerUid.trim() })
      });
      const data = await res.json();
      
      if (res.ok) {
        await refreshUser();
        navigate("/");
      } else {
        setError(data.error || "Failed to link partner.");
      }
    } catch (err: any) {
      setError(err.message || "Failed to link partner.");
    } finally {
      setLoading(false);
    }
  };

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

        <div className="mb-8 p-6 bg-sand-50 rounded-2xl border border-sand-200 text-center relative overflow-hidden group">
          <p className="text-[10px] uppercase tracking-widest font-bold text-sand-700 mb-2">{t("your_code")}</p>
          <div className="flex items-center justify-center gap-2 relative z-10">
            <code className="text-sm md:text-base font-mono text-brown-900 bg-white px-3 py-2 rounded shadow-sm border border-sand-200 break-all max-w-[80%] select-all">
              {appUser?.uid || "Loading..."}
            </code>
            <button 
              onClick={handleCopy}
              className="p-2 text-sand-700 hover:text-brown-800 transition-colors bg-white rounded shadow-sm border border-sand-200 shrink-0"
              title={t("copy")}
            >
              {copied ? <Check className="w-4 h-4 text-green-500" /> : <Copy className="w-4 h-4" />}
            </button>
          </div>
        </div>

        <form onSubmit={handleLink} className="space-y-4">
          <div>
            <label className="block text-[10px] font-bold uppercase tracking-widest text-sand-700 mb-1">
              {t("partner_code")}
            </label>
            <input
              type="text"
              required
              placeholder={t("paste_code") || "Paste code here"}
              className="w-full px-4 py-3 bg-sand-50 border border-sand-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-brown-800 transition-shadow text-center font-mono"
              value={partnerUid}
              onChange={(e) => setPartnerUid(e.target.value)}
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

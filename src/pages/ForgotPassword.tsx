import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { LanguageToggle } from "../components/LanguageToggle";
import { Turnstile } from "@marsidev/react-turnstile";
import { useAuth } from "../context/AuthContext";

export default function ForgotPassword() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  
  const [mode, setMode] = useState<"partner" | "recovery_key">("partner");
  const [step, setStep] = useState<1 | 2>(1); // Step 1: Request/Input, Step 2: Code+Password
  
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [recoveryKey, setRecoveryKey] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  
  const [turnstileToken, setTurnstileToken] = useState<string | undefined>();
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  const { turnstileSiteKey: siteKey } = useAuth();

  const handlePartnerRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setSuccess("");
    try {
      const res = await fetch('/api/auth/forgot-password/request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, turnstileToken })
      });
      const data = await res.json();
      if (res.ok) {
        setStep(2);
        setSuccess(t("request_sent"));
      } else {
        setError(data.error ? t(data.error) : t("error"));
      }
    } catch (err: any) {
      setError(err.message ? t(err.message) : t("error"));
    }
  };

  const handleResetWithCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    if (newPassword !== confirmPassword) {
      return setError(t("error") + ": Passwords do not match");
    }
    try {
      const res = await fetch('/api/auth/forgot-password/reset-with-code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, code, newPassword })
      });
      const data = await res.json();
      if (res.ok) {
        navigate('/login', { replace: true });
      } else {
        setError(data.error ? t(data.error) : t("error"));
      }
    } catch (err: any) {
      setError(err.message ? t(err.message) : t("error"));
    }
  };

  const handleResetWithKey = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    if (newPassword !== confirmPassword) {
      return setError(t("error") + ": Passwords do not match");
    }
    try {
      const res = await fetch('/api/auth/forgot-password/reset-with-key', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, recoveryKey, newPassword })
      });
      const data = await res.json();
      if (res.ok) {
        navigate('/login', { replace: true });
      } else {
        setError(data.error ? t(data.error) : t("error"));
      }
    } catch (err: any) {
      setError(err.message ? t(err.message) : t("error"));
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-sand-50 px-4 font-sans relative">
      <LanguageToggle />
      <div className="bg-white p-8 border border-sand-200 rounded-3xl shadow-sm w-full max-w-sm">
        <div className="flex flex-col items-center mb-8">
          <div className="w-16 h-16 bg-tan-500 rounded-full flex items-center justify-center text-white font-serif italic text-3xl mb-4">
            W
          </div>
          <h1 className="text-2xl font-serif font-bold text-brown-800">{t("forgot_password")}</h1>
          <p className="text-sand-700 text-sm mt-2 text-center">
            {mode === "partner" ? t("forgot_password_desc") : t("recovery_key_desc")}
          </p>
        </div>

        {error && <div className="bg-red-50 text-red-600 text-[11px] p-3 rounded-xl mb-4 uppercase tracking-wider font-bold">{error}</div>}
        {success && <div className="bg-green-50 text-green-600 text-[11px] p-3 rounded-xl mb-4 uppercase tracking-wider font-bold">{success}</div>}

        {mode === "partner" && step === 1 && (
          <form onSubmit={handlePartnerRequest} className="space-y-4">
            <div>
              <label className="block text-[10px] font-bold uppercase tracking-widest text-sand-700 mb-1">{t("email")}</label>
              <input
                type="email"
                required
                className="w-full px-4 py-3 bg-sand-50 border border-sand-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-brown-800 transition-shadow"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>
            
            {siteKey && (
              <div className="flex justify-center mt-2">
                <Turnstile siteKey={siteKey} onSuccess={setTurnstileToken} options={{ theme: 'light' }} />
              </div>
            )}

            <button
              type="submit"
              disabled={!!siteKey && !turnstileToken}
              className="w-full bg-brown-800 hover:bg-brown-900 disabled:opacity-50 text-white font-medium py-3 rounded-xl transition-colors mt-2"
            >
              {t("request_partner_help")}
            </button>
          </form>
        )}

        {mode === "partner" && step === 2 && (
          <form onSubmit={handleResetWithCode} className="space-y-4">
            <div>
              <label className="block text-[10px] font-bold uppercase tracking-widest text-sand-700 mb-1">{t("verify_code")}</label>
              <input
                type="text"
                required
                className="w-full px-4 py-3 bg-sand-50 border border-sand-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-brown-800 transition-shadow tracking-widest font-mono"
                value={code}
                onChange={(e) => setCode(e.target.value)}
              />
            </div>
            <div>
              <label className="block text-[10px] font-bold uppercase tracking-widest text-sand-700 mb-1">{t("new_password")}</label>
              <input
                type="password"
                required
                className="w-full px-4 py-3 bg-sand-50 border border-sand-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-brown-800 transition-shadow"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
              />
            </div>
            <div>
              <label className="block text-[10px] font-bold uppercase tracking-widest text-sand-700 mb-1">{t("confirm_password")}</label>
              <input
                type="password"
                required
                className="w-full px-4 py-3 bg-sand-50 border border-sand-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-brown-800 transition-shadow"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
              />
            </div>
            <button
              type="submit"
              className="w-full bg-brown-800 hover:bg-brown-900 text-white font-medium py-3 rounded-xl transition-colors mt-2"
            >
              {t("reset_password")}
            </button>
          </form>
        )}

        {mode === "recovery_key" && (
          <form onSubmit={handleResetWithKey} className="space-y-4">
            <div>
              <label className="block text-[10px] font-bold uppercase tracking-widest text-sand-700 mb-1">{t("email")}</label>
              <input
                type="email"
                required
                className="w-full px-4 py-3 bg-sand-50 border border-sand-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-brown-800 transition-shadow"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>
            <div>
              <label className="block text-[10px] font-bold uppercase tracking-widest text-sand-700 mb-1">{t("recovery_key")}</label>
              <input
                type="text"
                required
                className="w-full px-4 py-3 bg-sand-50 border border-sand-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-brown-800 transition-shadow tracking-widest font-mono"
                value={recoveryKey}
                onChange={(e) => setRecoveryKey(e.target.value.toUpperCase())}
                placeholder="XXXXX-XXXXX-XXXXX-XXXXX-XXXXX"
              />
            </div>
            <div>
              <label className="block text-[10px] font-bold uppercase tracking-widest text-sand-700 mb-1">{t("new_password")}</label>
              <input
                type="password"
                required
                className="w-full px-4 py-3 bg-sand-50 border border-sand-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-brown-800 transition-shadow"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
              />
            </div>
            <div>
              <label className="block text-[10px] font-bold uppercase tracking-widest text-sand-700 mb-1">{t("confirm_password")}</label>
              <input
                type="password"
                required
                className="w-full px-4 py-3 bg-sand-50 border border-sand-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-brown-800 transition-shadow"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
              />
            </div>
            <button
              type="submit"
              className="w-full bg-brown-800 hover:bg-brown-900 text-white font-medium py-3 rounded-xl transition-colors mt-2"
            >
              {t("reset_password")}
            </button>
          </form>
        )}

        <div className="flex flex-col gap-2 mt-6 text-center">
          {mode === "partner" ? (
            <button 
              onClick={() => { setMode("recovery_key"); setStep(1); setError(""); setSuccess(""); }}
              className="text-sm text-sand-700 hover:text-brown-800 transition-colors"
            >
              {t("partner_also_forgot")}
            </button>
          ) : (
            <button 
              onClick={() => { setMode("partner"); setError(""); setSuccess(""); }}
              className="text-sm text-sand-700 hover:text-brown-800 transition-colors"
            >
              {t("use_partner_assist")}
            </button>
          )}
          <Link to="/login" className="text-sm text-tan-500 font-bold hover:underline">
            {t("login")}
          </Link>
        </div>
      </div>
    </div>
  );
}

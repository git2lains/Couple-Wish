import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { LanguageToggle } from "../components/LanguageToggle";
import { Turnstile } from "@marsidev/react-turnstile";
import { apiFetch } from "../lib/api";
import { shouldShowTurnstileWidget } from "../lib/platform";
import { getPasswordProblem } from "../lib/password";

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

  const siteKey = import.meta.env.VITE_TURNSTILE_SITE_KEY;
  const showTurnstileWidget = shouldShowTurnstileWidget();

  const handlePartnerRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setSuccess("");
    try {
      const res = await apiFetch('/api/auth/forgot-password/request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email,
          // Only defined when the widget actually rendered; the server
          // decides whether a missing token is acceptable.
          turnstileToken,
        })
      });
      const data = await res.json();
      if (res.ok) {
        setStep(2);
        setSuccess(t("request_sent"));
      } else {
        setTurnstileToken(undefined);
        setError(data.error || t("error"));
      }
    } catch (err: any) {
      setTurnstileToken(undefined);
      setError(err.message || t("error"));
    }
  };

  const handleResetWithCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    if (newPassword !== confirmPassword) {
      return setError(t("passwords_dont_match") || "Passwords do not match");
    }
    const problem = getPasswordProblem(newPassword);
    if (problem) {
      return setError(t(problem === "too_short" ? "password_too_short" : "password_too_long"));
    }
    try {
      const res = await apiFetch('/api/auth/forgot-password/reset-with-code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim(), code: code.trim(), newPassword })
      });
      const data = await res.json();
      if (res.ok) {
        navigate('/login', { replace: true });
      } else {
        setError(data.error || t("error"));
      }
    } catch (err: any) {
      setError(err.message || t("error"));
    }
  };

  const handleResetWithKey = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    if (newPassword !== confirmPassword) {
      return setError(t("passwords_dont_match") || "Passwords do not match");
    }
    const problem = getPasswordProblem(newPassword);
    if (problem) {
      return setError(t(problem === "too_short" ? "password_too_short" : "password_too_long"));
    }
    try {
      const res = await apiFetch('/api/auth/forgot-password/reset-with-key', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, recoveryKey, newPassword })
      });
      const data = await res.json();
      if (res.ok) {
        navigate('/login', { replace: true });
      } else {
        setError(data.error || t("error"));
      }
    } catch (err: any) {
      setError(err.message || t("error"));
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-sand-50 px-4 py-8 pt-safe pb-safe font-sans relative">
      <LanguageToggle />
      <div className="bg-white p-6 sm:p-8 border border-sand-200 rounded-3xl shadow-sm w-full max-w-sm">
        <div className="flex flex-col items-center mb-6 sm:mb-8">
          <div className="w-14 h-14 sm:w-16 sm:h-16 bg-tan-500 rounded-full flex items-center justify-center text-white font-serif italic text-2xl sm:text-3xl mb-3 sm:mb-4">
            W
          </div>
          <h1 className="text-2xl font-serif font-bold text-brown-800">{t("forgot_password")}</h1>
          <p className="text-sand-700 text-sm mt-1.5 text-center">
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
                autoComplete="email"
                className="w-full px-4 py-3 bg-sand-50 border border-sand-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-brown-800 transition-shadow text-base"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>
            
            {showTurnstileWidget && siteKey && (
              <div className="flex justify-center mt-2 overflow-x-auto">
                <Turnstile
                  siteKey={siteKey}
                  onSuccess={setTurnstileToken}
                  onExpire={() => setTurnstileToken(undefined)}
                  onError={() => setError("The CAPTCHA could not be loaded. Please refresh the page.")}
                  options={{ theme: 'light' }}
                />
              </div>
            )}

            <button
              type="submit"
              disabled={showTurnstileWidget && !turnstileToken}
              className="w-full bg-brown-800 hover:bg-brown-900 active:scale-[0.99] disabled:opacity-50 text-white font-medium py-3.5 rounded-xl transition-all mt-2"
            >
              {t("request_partner_help")}
            </button>
            <button
              type="button"
              onClick={() => { setStep(2); setError(""); setSuccess(""); }}
              className="w-full text-xs text-sand-700 hover:text-brown-800 transition-colors pt-1"
            >
              {t("verify_code")} →
            </button>
          </form>
        )}

        {mode === "partner" && step === 2 && (
          <form onSubmit={handleResetWithCode} className="space-y-4">
            <div>
              <label className="block text-[10px] font-bold uppercase tracking-widest text-sand-700 mb-1">{t("email")}</label>
              <input
                type="email"
                required
                autoComplete="email"
                className="w-full px-4 py-3 bg-sand-50 border border-sand-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-brown-800 transition-shadow text-base"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>
            <div>
              <label className="block text-[10px] font-bold uppercase tracking-widest text-sand-700 mb-1">{t("verify_code")}</label>
              <input
                type="text"
                required
                className="w-full px-4 py-3 bg-sand-50 border border-sand-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-brown-800 transition-shadow tracking-widest font-mono text-base"
                value={code}
                onChange={(e) => setCode(e.target.value)}
              />
            </div>
            <div>
              <label className="block text-[10px] font-bold uppercase tracking-widest text-sand-700 mb-1">{t("new_password")}</label>
              <input
                type="password"
                required
                minLength={8}
                maxLength={72}
                autoComplete="new-password"
                className="w-full px-4 py-3 bg-sand-50 border border-sand-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-brown-800 transition-shadow text-base"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
              />
            </div>
            <div>
              <label className="block text-[10px] font-bold uppercase tracking-widest text-sand-700 mb-1">{t("confirm_password")}</label>
              <input
                type="password"
                required
                minLength={8}
                maxLength={72}
                autoComplete="new-password"
                className="w-full px-4 py-3 bg-sand-50 border border-sand-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-brown-800 transition-shadow text-base"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
              />
            </div>
            <button
              type="submit"
              className="w-full bg-brown-800 hover:bg-brown-900 active:scale-[0.99] text-white font-medium py-3.5 rounded-xl transition-all mt-2"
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
                autoComplete="email"
                className="w-full px-4 py-3 bg-sand-50 border border-sand-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-brown-800 transition-shadow text-base"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>
            <div>
              <label className="block text-[10px] font-bold uppercase tracking-widest text-sand-700 mb-1">{t("recovery_key")}</label>
              <input
                type="text"
                required
                className="w-full px-4 py-3 bg-sand-50 border border-sand-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-brown-800 transition-shadow tracking-widest font-mono text-sm sm:text-base"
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
                minLength={8}
                maxLength={72}
                autoComplete="new-password"
                className="w-full px-4 py-3 bg-sand-50 border border-sand-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-brown-800 transition-shadow text-base"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
              />
            </div>
            <div>
              <label className="block text-[10px] font-bold uppercase tracking-widest text-sand-700 mb-1">{t("confirm_password")}</label>
              <input
                type="password"
                required
                minLength={8}
                maxLength={72}
                autoComplete="new-password"
                className="w-full px-4 py-3 bg-sand-50 border border-sand-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-brown-800 transition-shadow text-base"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
              />
            </div>
            <button
              type="submit"
              className="w-full bg-brown-800 hover:bg-brown-900 active:scale-[0.99] text-white font-medium py-3.5 rounded-xl transition-all mt-2"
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

import React, { useState } from "react";
import { Link, useNavigate, Navigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { useTranslation } from "react-i18next";
import { LanguageToggle } from "../components/LanguageToggle";
import { Turnstile } from "@marsidev/react-turnstile";

export default function Register() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [nickname, setNickname] = useState("");
  const [error, setError] = useState("");
  const [turnstileToken, setTurnstileToken] = useState<string | undefined>();
  const navigate = useNavigate();
  const { appUser, login, turnstileSiteKey: siteKey } = useAuth();
  const { t } = useTranslation();

  if (appUser) {
    return <Navigate to="/" replace />;
  }

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    
    try {
      const res = await fetch('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password, nickname, turnstileToken })
      });
      const data = await res.json();
      if (res.ok) {
        login(data.token, data.user);
        navigate("/setup");
      } else {
        setError(data.error ? t(data.error) : t("failed_register"));
      }
    } catch (err: any) {
      setError(err.message ? t(err.message) : t("failed_register"));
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
          <h1 className="text-2xl font-serif font-bold text-brown-800">{t("create_account")}</h1>
          <p className="text-sand-700 text-sm mt-2">{t("join")}</p>
        </div>

        {error && <div className="bg-red-50 text-red-600 text-[11px] p-3 rounded-xl mb-4 uppercase tracking-wider font-bold">{error}</div>}

        <form onSubmit={handleRegister} className="space-y-4">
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
            <label className="block text-[10px] font-bold uppercase tracking-widest text-sand-700 mb-1">{t("nickname")}</label>
            <input
              type="text"
              required
              className="w-full px-4 py-3 bg-sand-50 border border-sand-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-brown-800 transition-shadow"
              value={nickname}
              onChange={(e) => setNickname(e.target.value)}
            />
          </div>
          <div>
            <label className="block text-[10px] font-bold uppercase tracking-widest text-sand-700 mb-1">{t("password")}</label>
            <input
              type="password"
              required
              minLength={6}
              className="w-full px-4 py-3 bg-sand-50 border border-sand-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-brown-800 transition-shadow"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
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
            {t("sign_up")}
          </button>
        </form>

        <p className="text-center text-sm text-sand-700 mt-6">
          {t("already_have_account")}{" "}
          <Link to="/login" className="text-tan-500 font-bold hover:underline">
            {t("login")}
          </Link>
        </p>
      </div>
    </div>
  );
}

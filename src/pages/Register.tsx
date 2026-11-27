import { useEffect, useState } from "react";
import { Link, useNavigate, Navigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { useTranslation } from "react-i18next";
import { LanguageToggle } from "../components/LanguageToggle";
import { Turnstile } from "@marsidev/react-turnstile";
import { apiFetch } from "../lib/api";
import { isNativeMobileApp, shouldShowTurnstileWidget } from "../lib/platform";
import { getPasswordProblem } from "../lib/password";
import { getNativeDeviceMetadata } from "../lib/secure-storage";

export default function Register() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [nickname, setNickname] = useState("");
  const [error, setError] = useState("");
  const [turnstileToken, setTurnstileToken] = useState<string | undefined>();
  const [allowRegistration, setAllowRegistration] = useState(true);
  const navigate = useNavigate();
  const { appUser, login } = useAuth();
  const { t } = useTranslation();

  const siteKey = import.meta.env.VITE_TURNSTILE_SITE_KEY;
  const showTurnstileWidget = shouldShowTurnstileWidget();
  const isNative = isNativeMobileApp();

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await apiFetch('/api/auth/registration-status');
        if (!res.ok) return;
        const data = await res.json();
        if (active && typeof data?.allowRegistration === 'boolean') {
          setAllowRegistration(data.allowRegistration);
        }
      } catch {
        // Fallback to server-side enforcement if status check fails
      }
    })();

    return () => {
      active = false;
    };
  }, []);

  if (appUser) {
    return <Navigate to="/" replace />;
  }

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");

    const problem = getPasswordProblem(password);
    if (problem) {
      setError(t(problem === "too_short" ? "password_too_short" : "password_too_long"));
      return;
    }

    try {
      const nativeDevice = await getNativeDeviceMetadata();
      const res = await apiFetch('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email,
          password,
          nickname,
          // Only defined when the widget actually rendered; the server
          // decides whether a missing token is acceptable.
          turnstileToken,
          ...nativeDevice,
        })
      });
      const data = await res.json();
      if (res.ok) {
        login(data.token, data.user, data.refreshToken);
        navigate("/setup");
      } else if (res.status === 403 && data?.code === 'REGISTRATION_DISABLED') {
        setAllowRegistration(false);
        setError(t("registration_disabled"));
      } else {
        setError(data.error || t("failed_register"));
      }
    } catch (err: any) {
      setError(err.message || t("failed_register"));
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
          <h1 className="text-2xl font-serif font-bold text-brown-800">{t("create_account")}</h1>
          <p className="text-sand-700 text-sm mt-1.5">{t("join")}</p>
        </div>

        {error && <div className="bg-red-50 text-red-600 text-[11px] p-3 rounded-xl mb-4 uppercase tracking-wider font-bold">{error}</div>}

        {!allowRegistration ? (
          <div className="space-y-4 text-center">
            <div className="bg-sand-50 text-brown-800 text-sm p-4 rounded-xl border border-sand-200">
              {t("registration_disabled")}
            </div>
            <Link
              to="/login"
              className="block w-full bg-brown-800 hover:bg-brown-900 active:scale-[0.99] text-white font-medium py-3.5 rounded-xl transition-all"
            >
              {t("back_to_login")}
            </Link>
          </div>
        ) : (
          <>
            <form onSubmit={handleRegister} className="space-y-4">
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
                <label className="block text-[10px] font-bold uppercase tracking-widest text-sand-700 mb-1">{t("nickname")}</label>
                <input
                  type="text"
                  required
                  className="w-full px-4 py-3 bg-sand-50 border border-sand-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-brown-800 transition-shadow text-base"
                  value={nickname}
                  onChange={(e) => setNickname(e.target.value)}
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold uppercase tracking-widest text-sand-700 mb-1">{t("password")}</label>
                <input
                  type="password"
                  required
                  minLength={8}
                  maxLength={72}
                  autoComplete="new-password"
                  className="w-full px-4 py-3 bg-sand-50 border border-sand-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-brown-800 transition-shadow text-base"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </div>

              {showTurnstileWidget && siteKey && (
                <div className="flex justify-center mt-2 overflow-x-auto">
                  <Turnstile
                    siteKey={siteKey}
                    onSuccess={setTurnstileToken}
                    onExpire={() => setTurnstileToken(undefined)}
                    onError={() =>
                      setError("The CAPTCHA could not be loaded. Please refresh the page.")
                    }
                    options={{ theme: 'light' }}
                  />
                </div>
              )}

              {!siteKey && !isNative && (
                <div className="bg-amber-50 text-amber-700 text-[11px] p-3 rounded-xl border border-amber-200 uppercase tracking-wider font-bold">
                  The CAPTCHA is not configured for this build (VITE_TURNSTILE_SITE_KEY is missing). The server will reject the registration until it is set.
                </div>
              )}

              <button
                type="submit"
                disabled={showTurnstileWidget && !turnstileToken}
                className="w-full bg-brown-800 hover:bg-brown-900 active:scale-[0.99] disabled:opacity-50 text-white font-medium py-3.5 rounded-xl transition-all mt-2"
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
          </>
        )}
      </div>
    </div>
  );
}

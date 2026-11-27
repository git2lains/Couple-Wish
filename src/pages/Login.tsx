import { useEffect, useState } from "react";
import { Link, useNavigate, Navigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { useTranslation } from "react-i18next";
import { LanguageToggle } from "../components/LanguageToggle";
import { Turnstile } from "@marsidev/react-turnstile";
import { apiFetch, getApiBaseUrl, setApiBaseUrl } from "../lib/api";
import { isNativeMobileApp, shouldShowTurnstileWidget } from "../lib/platform";
import { getNativeDeviceMetadata } from "../lib/secure-storage";
import { Server } from "lucide-react";

export default function Login() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [turnstileToken, setTurnstileToken] = useState<string | undefined>();
  const [error, setError] = useState("");
  const [showServerConfig, setShowServerConfig] = useState(false);
  const [serverUrl, setServerUrl] = useState(() => getApiBaseUrl());
  const [allowRegistration, setAllowRegistration] = useState(true);
  const navigate = useNavigate();
  const { appUser, login } = useAuth();
  const { t } = useTranslation();

  const siteKey = import.meta.env.VITE_TURNSTILE_SITE_KEY;
  const showTurnstileWidget = shouldShowTurnstileWidget();
  const isNative = isNativeMobileApp();

  useEffect(() => {
    let active = true;
    const trimmed = serverUrl.trim();
    if (isNative && trimmed && !/^https:\/\//i.test(trimmed)) {
      return;
    }

    (async () => {
      try {
        const res = await apiFetch('/api/auth/registration-status');
        if (!res.ok) return;
        const data = await res.json();
        if (active && typeof data?.allowRegistration === 'boolean') {
          setAllowRegistration(data.allowRegistration);
        }
      } catch {
        // Keep registration link visible if status check cannot be reached
      }
    })();

    return () => {
      active = false;
    };
  }, [isNative, showServerConfig, serverUrl]);

  if (appUser) {
    return <Navigate to="/" replace />;
  }

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    if (isNative) {
      // The Android build blocks cleartext traffic, so an `http://` backend
      // would fail with an opaque network error. Reject it up front.
      const trimmed = serverUrl.trim();
      if (trimmed && !/^https:\/\//i.test(trimmed)) {
        setError("The server URL must use https://");
        return;
      }
      setApiBaseUrl(serverUrl);
    }
    try {
      const nativeDevice = await getNativeDeviceMetadata();
      const res = await apiFetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email,
          password,
          // The token is only defined when the widget actually rendered.
          // The server decides whether a missing token is acceptable.
          turnstileToken,
          ...nativeDevice,
        })
      });
      const data = await res.json();
      if (res.ok) {
        login(data.token, data.user, data.refreshToken);
        navigate("/");
      } else {
        setError(data.error || t("failed_login"));
      }
    } catch (err: any) {
      setError(err.message || t("failed_login"));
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
          <h1 className="text-2xl font-serif font-bold text-brown-800">{t("app_name")}</h1>
          <p className="text-sand-700 text-sm mt-1.5">{t("sign_in")}</p>
        </div>

        {error && <div className="bg-red-50 text-red-600 text-[11px] p-3 rounded-xl mb-4 uppercase tracking-wider font-bold">{error}</div>}

        <form onSubmit={handleLogin} className="space-y-4">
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
            <label className="block text-[10px] font-bold uppercase tracking-widest text-sand-700 mb-1">{t("password")}</label>
            <input
              type="password"
              required
              autoComplete="current-password"
              className="w-full px-4 py-3 bg-sand-50 border border-sand-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-brown-800 transition-shadow text-base"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>

          {isNative && (
            <div className="pt-1">
              <button
                type="button"
                onClick={() => setShowServerConfig(!showServerConfig)}
                className="flex items-center gap-1.5 text-xs text-sand-700 hover:text-brown-800 font-medium"
              >
                <Server className="w-3.5 h-3.5" />
                {t("configure_server") || "Server Settings"}
              </button>
              {showServerConfig && (
                <div className="mt-2">
                  <label className="block text-[10px] font-bold uppercase tracking-widest text-sand-700 mb-1">
                    {t("server_url") || "Server URL"}
                  </label>
                  <input
                    type="url"
                    placeholder={t("server_url_placeholder") || "https://your-couple-wish.pages.dev"}
                    className="w-full px-3 py-2.5 bg-sand-50 border border-sand-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-brown-800 text-sm"
                    value={serverUrl}
                    onChange={(e) => {
                      setServerUrl(e.target.value);
                      setApiBaseUrl(e.target.value);
                    }}
                  />
                </div>
              )}
            </div>
          )}
          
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
              The CAPTCHA is not configured for this build (VITE_TURNSTILE_SITE_KEY is missing). The server will reject the login until it is set.
            </div>
          )}

          <button
            type="submit"
            disabled={showTurnstileWidget && !turnstileToken}
            className="w-full bg-brown-800 hover:bg-brown-900 active:scale-[0.99] disabled:opacity-50 text-white font-medium py-3.5 rounded-xl transition-all mt-2"
          >
            {t("login")}
          </button>
        </form>

        {allowRegistration ? (
          <p className="text-center text-sm text-sand-700 mt-6">
            {t("no_account")}{" "}
            <Link to="/register" className="text-tan-500 font-bold hover:underline">
              {t("register")}
            </Link>
          </p>
        ) : (
          <p className="text-center text-xs text-sand-500 mt-6">
            {t("registration_disabled")}
          </p>
        )}
        <p className="text-center text-sm text-sand-700 mt-2">
          <Link to="/forgot-password" className="text-sand-500 hover:text-brown-800 transition-colors">
            {t("forgot_password")}
          </Link>
        </p>
      </div>
    </div>
  );
}

import { Outlet, NavLink, useNavigate } from "react-router-dom";
import { Heart, Home, BarChart2, LogOut, Globe, Image as ImageIcon, Download } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { useTranslation } from "react-i18next";
import { useEffect } from "react";
import { useDialog } from "../context/DialogContext";

export function MainLayout() {
  const navigate = useNavigate();
  const { token, logout } = useAuth();
  const { t, i18n } = useTranslation();
  const { showAlert, showConfirm } = useDialog();

  const handleDownloadKey = (key: string) => {
    const element = document.createElement("a");
    const file = new Blob([key], { type: 'text/plain' });
    element.href = URL.createObjectURL(file);
    element.download = "CoupleWish_Recovery_Key.txt";
    document.body.appendChild(element);
    element.click();
    document.body.removeChild(element);
  };

  useEffect(() => {
    if (!token) return;
    const checkRecoveryKey = async () => {
      try {
        const res = await fetch('/api/auth/recovery-key/check', {
          headers: { Authorization: `Bearer ${token}` }
        });
        if (!res.ok) return;
        const data = await res.json();
        
        if (!data.hasKey) {
          const genRes = await fetch('/api/auth/recovery-key/generate', {
            method: 'POST',
            headers: { Authorization: `Bearer ${token}` }
          });
          const genData = await genRes.json();
          if (genData.key) {
            const keyMsg = (
              <div className="flex flex-col gap-4 mt-2">
                <div>{t("new_recovery_key_is") || "Your new recovery key is:"}</div>
                <div className="bg-sand-100 p-3 rounded-xl font-mono text-center tracking-wider text-brown-900 select-all border border-sand-200">
                  {genData.key}
                </div>
                <div>{t("please_save_securely") || "Please save it securely."}</div>
                <button 
                  onClick={() => handleDownloadKey(genData.key)}
                  className="flex items-center justify-center gap-2 px-4 py-2.5 bg-tan-500 hover:bg-tan-600 text-white rounded-xl transition-colors font-medium text-sm mt-1 shadow-sm w-full"
                >
                  <Download className="w-4 h-4" />
                  {t("download_key") || "Download Key (.txt)"}
                </button>
              </div>
            );
            await showAlert(keyMsg, t("new_recovery_key_title") || "New Recovery Key");
          }
        }
      } catch (e) {
        console.error("Failed to check recovery key", e);
      }
    };

    const checkPendingRequests = async () => {
      try {
        const res = await fetch('/api/auth/forgot-password/pending', {
          headers: { Authorization: `Bearer ${token}` }
        });
        if (!res.ok) return;
        const requests = await res.json();
        
        if (requests && requests.length > 0) {
          const req = requests[0];
          const confirm = await showConfirm(
            t("partner_assist_popup_subtext") || "Help reset your partner's password?",
            t("partner_assist_popup_title") || "Partner Assist",
            t("agree") || "Agree",
            t("cancel") || "Cancel"
          );
          
          if (confirm) {
            const approveRes = await fetch('/api/auth/forgot-password/approve', {
              method: 'POST',
              headers: { 
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}` 
              },
              body: JSON.stringify({ requestId: req.id })
            });
            const approveData = await approveRes.json();
            if (approveRes.ok && approveData.code) {
              const codeMsg = `${t("copy_code") || "Copy code"}:\n\n${approveData.code}`;
              await showAlert(codeMsg, t("success") || "Success");
            } else {
              await showAlert(approveData.error || "Failed to approve", t("error") || "Error");
            }
          }
        }
      } catch (e) {
        console.error("Failed to check pending requests", e);
      }
    };

    const init = async () => {
      await checkRecoveryKey();
      await checkPendingRequests();
    };

    init();
  }, [token, t, showAlert, showConfirm]);

  const handleLogout = async () => {
    logout();
    navigate("/login");
  };

  const toggleLanguage = () => {
    const nextLang = i18n.language === 'en' ? 'zh' : 'en';
    i18n.changeLanguage(nextLang);
    localStorage.setItem('language', nextLang);
  };

  return (
    <div className="flex flex-col min-h-screen bg-sand-50 text-brown-900 font-sans">
      <header className="bg-white border-b border-sand-200 sticky top-0 z-10">
        <div className="max-w-4xl mx-auto px-4 sm:px-8 h-20 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-tan-500 rounded-full flex items-center justify-center text-white font-serif italic text-xl">W</div>
            <h1 className="font-serif text-2xl font-bold tracking-tight text-brown-800">{t("app_name")}</h1>
          </div>
          <div className="flex items-center gap-4">
            <button onClick={toggleLanguage} className="text-sand-700 hover:text-brown-800 flex items-center gap-1 text-sm font-medium">
              <Globe className="w-5 h-5" />
              {i18n.language === 'en' ? '中文' : 'EN'}
            </button>
            <button onClick={() => navigate("/settings")} className="text-sand-700 hover:text-brown-800 p-2" title={t("nav_settings") || "Settings"}>
              <LogOut className="w-5 h-5 hidden" />
              <div className="w-5 h-5 flex items-center justify-center">
                <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="3"></circle><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"></path></svg>
              </div>
            </button>
            <button onClick={handleLogout} className="text-sand-700 hover:text-brown-800 p-2" title={t("nav_logout")}>
              <LogOut className="w-5 h-5" />
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 w-full max-w-4xl mx-auto p-4 sm:p-8 pb-24">
        <Outlet />
      </main>

      <nav className="fixed bottom-0 left-0 right-0 bg-white border-t border-sand-200 pb-safe">
        <div className="max-w-4xl mx-auto flex items-center justify-around h-16">
          <NavLink
            to="/"
            className={({ isActive }) =>
              `flex flex-col items-center justify-center w-full h-full space-y-1 ${
                isActive ? "text-tan-500" : "text-sand-700 hover:text-brown-800"
              }`
            }
          >
            <Home className="w-6 h-6" />
            <span className="text-[10px] font-medium">{t("nav_dashboard")}</span>
          </NavLink>
          <NavLink
            to="/wishes/new"
            className={({ isActive }) =>
              `flex flex-col items-center justify-center w-full h-full space-y-1 ${
                isActive ? "text-tan-500" : "text-sand-700 hover:text-brown-800"
              }`
            }
          >
            <Heart className="w-6 h-6" />
            <span className="text-[10px] font-medium">{t("new_wish")}</span>
          </NavLink>
          <NavLink
            to="/memories"
            className={({ isActive }) =>
              `flex flex-col items-center justify-center w-full h-full space-y-1 ${
                isActive ? "text-tan-500" : "text-sand-700 hover:text-brown-800"
              }`
            }
          >
            <ImageIcon className="w-6 h-6" />
            <span className="text-[10px] font-medium">{t("nav_memories") || "Memories"}</span>
          </NavLink>
          <NavLink
            to="/secrets"
            className={({ isActive }) =>
              `flex flex-col items-center justify-center w-full h-full space-y-1 ${
                isActive ? "text-tan-500" : "text-sand-700 hover:text-brown-800"
              }`
            }
          >
            <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="w-6 h-6"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"></path></svg>
            <span className="text-[10px] font-medium">{t("secret_messages") || "Secrets"}</span>
          </NavLink>
          <NavLink
            to="/statistics"
            className={({ isActive }) =>
              `flex flex-col items-center justify-center w-full h-full space-y-1 ${
                isActive ? "text-tan-500" : "text-sand-700 hover:text-brown-800"
              }`
            }
          >
            <BarChart2 className="w-6 h-6" />
            <span className="text-[10px] font-medium">{t("nav_stats")}</span>
          </NavLink>
        </div>
      </nav>
    </div>
  );
}

import { Outlet, NavLink, useNavigate } from "react-router-dom";
import { Heart, Home, BarChart2, LogOut, Globe, Image as ImageIcon } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { useTranslation } from "react-i18next";
import { GlobalPopups } from "./GlobalPopups";

export function MainLayout() {
  const navigate = useNavigate();
  const { logout } = useAuth();
  const { t, i18n } = useTranslation();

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
      <GlobalPopups />
      <header className="bg-white/95 backdrop-blur-md border-b border-sand-200 sticky top-0 z-20 pt-safe">
        <div className="max-w-4xl mx-auto px-4 sm:px-8 h-16 sm:h-20 flex items-center justify-between">
          <div className="flex items-center gap-2.5 sm:gap-3">
            <div className="w-9 h-9 sm:w-10 sm:h-10 bg-tan-500 rounded-full flex items-center justify-center text-white font-serif italic text-lg sm:text-xl shrink-0">W</div>
            <h1 className="font-serif text-xl sm:text-2xl font-bold tracking-tight text-brown-800 truncate">{t("app_name")}</h1>
          </div>
          <div className="flex items-center gap-2 sm:gap-4">
            <button onClick={toggleLanguage} className="text-sand-700 hover:text-brown-800 active:scale-95 transition-all flex items-center gap-1 text-xs sm:text-sm font-medium px-2 py-1.5 rounded-lg hover:bg-sand-50">
              <Globe className="w-4 h-4 sm:w-5 sm:h-5" />
              {i18n.language === 'en' ? '中文' : 'EN'}
            </button>
            <button onClick={() => navigate("/settings")} className="text-sand-700 hover:text-brown-800 active:scale-95 transition-all p-2 rounded-lg hover:bg-sand-50" title={t("nav_settings") || "Settings"}>
              <LogOut className="w-5 h-5 hidden" />
              <div className="w-5 h-5 flex items-center justify-center">
                <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="3"></circle><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"></path></svg>
              </div>
            </button>
            <button onClick={handleLogout} className="text-sand-700 hover:text-brown-800 active:scale-95 transition-all p-2 rounded-lg hover:bg-sand-50" title={t("nav_logout")}>
              <LogOut className="w-5 h-5" />
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 w-full max-w-4xl mx-auto p-4 sm:p-8 pb-24 sm:pb-28">
        <Outlet />
      </main>

      <nav className="fixed bottom-0 left-0 right-0 bg-white/95 backdrop-blur-md border-t border-sand-200 pb-safe z-20 shadow-[0_-2px_10px_rgba(0,0,0,0.03)]">
        <div className="max-w-4xl mx-auto flex items-center justify-around h-16">
          <NavLink
            to="/"
            className={({ isActive }) =>
              `flex flex-col items-center justify-center w-full h-full space-y-1 select-none active:scale-95 transition-all ${
                isActive ? "text-tan-500 font-semibold" : "text-sand-700 hover:text-brown-800"
              }`
            }
          >
            <Home className="w-5 h-5 sm:w-6 sm:h-6" />
            <span className="text-[10px] font-medium truncate max-w-[64px]">{t("nav_dashboard")}</span>
          </NavLink>
          <NavLink
            to="/wishes/new"
            className={({ isActive }) =>
              `flex flex-col items-center justify-center w-full h-full space-y-1 select-none active:scale-95 transition-all ${
                isActive ? "text-tan-500 font-semibold" : "text-sand-700 hover:text-brown-800"
              }`
            }
          >
            <Heart className="w-5 h-5 sm:w-6 sm:h-6" />
            <span className="text-[10px] font-medium truncate max-w-[64px]">{t("new_wish")}</span>
          </NavLink>
          <NavLink
            to="/memories"
            className={({ isActive }) =>
              `flex flex-col items-center justify-center w-full h-full space-y-1 select-none active:scale-95 transition-all ${
                isActive ? "text-tan-500 font-semibold" : "text-sand-700 hover:text-brown-800"
              }`
            }
          >
            <ImageIcon className="w-5 h-5 sm:w-6 sm:h-6" />
            <span className="text-[10px] font-medium truncate max-w-[64px]">{t("nav_memories") || "Memories"}</span>
          </NavLink>
          <NavLink
            to="/secrets"
            className={({ isActive }) =>
              `flex flex-col items-center justify-center w-full h-full space-y-1 select-none active:scale-95 transition-all ${
                isActive ? "text-tan-500 font-semibold" : "text-sand-700 hover:text-brown-800"
              }`
            }
          >
            <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="w-5 h-5 sm:w-6 sm:h-6"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"></path></svg>
            <span className="text-[10px] font-medium truncate max-w-[64px]">{t("secret_messages") || "Secrets"}</span>
          </NavLink>
          <NavLink
            to="/statistics"
            className={({ isActive }) =>
              `flex flex-col items-center justify-center w-full h-full space-y-1 select-none active:scale-95 transition-all ${
                isActive ? "text-tan-500 font-semibold" : "text-sand-700 hover:text-brown-800"
              }`
            }
          >
            <BarChart2 className="w-5 h-5 sm:w-6 sm:h-6" />
            <span className="text-[10px] font-medium truncate max-w-[64px]">{t("nav_stats")}</span>
          </NavLink>
        </div>
      </nav>
    </div>
  );
}

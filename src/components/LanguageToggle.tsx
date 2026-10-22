import { Globe } from "lucide-react";
import { useTranslation } from "react-i18next";

export function LanguageToggle() {
  const { i18n } = useTranslation();

  const toggleLanguage = () => {
    const nextLang = i18n.language === 'en' ? 'zh' : 'en';
    i18n.changeLanguage(nextLang);
    localStorage.setItem('language', nextLang);
  };

  return (
    <button
      onClick={toggleLanguage}
      className="fixed top-4 right-4 z-20 mt-safe bg-white/80 hover:bg-white active:scale-95 backdrop-blur-sm px-3 py-2 rounded-full text-sand-700 hover:text-brown-800 flex items-center gap-1.5 text-sm font-medium transition-all shadow-sm border border-sand-200/60"
    >
      <Globe className="w-4 h-4 sm:w-5 sm:h-5" />
      <span>{i18n.language === 'en' ? '中文' : 'EN'}</span>
    </button>
  );
}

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
    <button onClick={toggleLanguage} className="absolute top-4 right-4 bg-white/50 hover:bg-white/80 backdrop-blur-sm p-2 rounded-full text-sand-700 hover:text-brown-800 flex items-center gap-1 text-sm font-medium transition-colors shadow-sm">
      <Globe className="w-5 h-5" />
      {i18n.language === 'en' ? '中文' : 'EN'}
    </button>
  );
}

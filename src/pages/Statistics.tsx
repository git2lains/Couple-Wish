import { useEffect, useState } from "react";
import { useAuth } from "../context/AuthContext";
import { useDialog } from "../context/DialogContext";
import { Heart, Clock, DollarSign, Target, Award, EyeOff } from "lucide-react";
import { useTranslation } from "react-i18next";
import { apiFetch } from "../lib/api";

export default function Statistics() {
  const { appUser, token } = useAuth();
  const { showConfirm } = useDialog();
  const { t } = useTranslation();
  const [loading, setLoading] = useState(true);
  const [showMyEffort, setShowMyEffort] = useState(false);
  
  // Stats about what partner did for me
  const [partnerTime, setPartnerTime] = useState(0);
  const [partnerCost, setPartnerCost] = useState(0);
  const [fulfilledForMe, setFulfilledForMe] = useState(0);
  
  // Stats about what I did for partner
  const [myTime, setMyTime] = useState(0);
  const [myCost, setMyCost] = useState(0);
  const [fulfilledByMe, setFulfilledByMe] = useState(0);

  useEffect(() => {
    if (!appUser?.uid || !token) return;

    const fetchStats = async () => {
      try {
        const res = await apiFetch('/api/statistics', {
          headers: { 'Authorization': `Bearer ${token}` }
        });
        if (res.ok) {
          const data = await res.json();
          setPartnerTime(data.partnerTime || 0);
          setPartnerCost(data.partnerCost || 0);
          setFulfilledForMe(data.fulfilledForMe || 0);
          setMyTime(data.myTime || 0);
          setMyCost(data.myCost || 0);
          setFulfilledByMe(data.fulfilledByMe || 0);
        }
      } catch (e) {
        console.error(e);
      } finally {
        setLoading(false);
      }
    };

    fetchStats();
  }, [appUser, token]);

  if (loading) return <div className="text-center py-20 text-gray-500">{t("calculating_stats")}</div>;

  const handleShowMyEffort = async () => {
    const confirmed = await showConfirm(t("encouragement_message"), t("show_my_effort"));
    if (confirmed) {
      setShowMyEffort(true);
    }
  };

  return (
    <div className="space-y-6 pb-32">
      <h1 className="text-2xl font-serif font-bold text-brown-800 mb-6 px-2">{t("relationship_journey")}</h1>

      {/* Partner's effort for me */}
      <div className="bg-brown-800 text-white rounded-2xl p-6 border border-brown-900 shadow-sm">
        <h2 className="text-[10px] font-bold uppercase tracking-widest text-white/50 mb-4 flex items-center gap-2">
          {t("partner_love")}
        </h2>
        
        <div className="grid grid-cols-2 gap-4 mb-4">
          <div className="bg-white/10 rounded-xl p-4 border border-white/5">
            <div className="text-[10px] text-white/60 mb-1 flex items-center gap-1 uppercase tracking-wider"><Clock className="w-3 h-3"/> {t("time_saved")}</div>
            <div className="text-2xl font-serif italic">{partnerTime} <span className="text-sm font-sans not-italic text-white/60">{t("hours")}</span></div>
          </div>
          <div className="bg-white/10 rounded-xl p-4 border border-white/5">
            <div className="text-[10px] text-white/60 mb-1 flex items-center gap-1 uppercase tracking-wider"><DollarSign className="w-3 h-3"/> {t("money_saved")}</div>
            <div className="text-2xl font-serif italic">{t("cost_symbol")}{partnerCost}</div>
          </div>
        </div>
        
        <div className="bg-white/10 rounded-xl p-4 border border-white/5 flex items-center justify-between">
          <div className="flex items-center gap-2 text-white/80">
            <span className="font-bold uppercase tracking-widest text-[10px]">{t("stats_for_me")}</span>
          </div>
          <span className="text-xl font-bold">{fulfilledForMe}</span>
        </div>
        
        <p className="text-[11px] text-white/50 text-center mt-4 italic font-serif">
          {t("grateful_slogan")}
        </p>
      </div>

      {/* My effort for partner */}
      <div className="bg-sand-100 rounded-2xl p-6 border border-sand-200">
        <h2 className="text-[10px] font-bold uppercase tracking-widest text-sand-700 mb-4 flex items-center gap-2">
          {t("your_devotion")}
        </h2>
        
        {!showMyEffort ? (
          <div className="py-6 flex flex-col items-center justify-center text-center">
            <div className="p-3 bg-white rounded-full shadow-sm border border-sand-200 mb-3 text-sand-400">
              <EyeOff className="w-6 h-6" />
            </div>
            <p className="text-sm text-sand-700 mb-4 px-4">{t("encouragement_message")}</p>
            <button
              onClick={handleShowMyEffort}
              className="px-6 py-2.5 bg-white border border-sand-200 text-brown-800 rounded-xl font-medium text-sm hover:bg-sand-50 transition-colors shadow-sm"
            >
              {t("show_my_effort")}
            </button>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-4 mb-4">
              <div className="bg-white rounded-xl p-4 shadow-sm border border-sand-200">
                <div className="text-[10px] text-sand-700 mb-1 flex items-center gap-1 uppercase tracking-wider"><Clock className="w-3 h-3"/> {t("time_saved")}</div>
                <div className="text-2xl font-serif italic text-brown-800">{myTime} <span className="text-sm font-sans not-italic text-sand-700">{t("hours")}</span></div>
              </div>
              <div className="bg-white rounded-xl p-4 shadow-sm border border-sand-200">
                <div className="text-[10px] text-sand-700 mb-1 flex items-center gap-1 uppercase tracking-wider"><DollarSign className="w-3 h-3"/> {t("money_saved")}</div>
                <div className="text-2xl font-serif italic text-brown-800">{t("cost_symbol")}{myCost}</div>
              </div>
            </div>

            <div className="bg-white rounded-xl p-4 shadow-sm border border-sand-200 flex items-center justify-between">
              <div className="flex items-center gap-2 text-brown-800">
                <span className="font-bold uppercase tracking-widest text-[10px]">{t("stats_by_me")}</span>
              </div>
              <span className="text-xl font-bold text-brown-800">{fulfilledByMe}</span>
            </div>
          </>
        )}
      </div>

    </div>
  );
}

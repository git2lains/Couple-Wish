import { useEffect, useState } from "react";
import { useAuth } from "../context/AuthContext";
import { Link } from "react-router-dom";
import { format } from "date-fns";
import { Heart, Clock, DollarSign } from "lucide-react";
import { cn } from "../lib/utils";
import { useTranslation } from "react-i18next";
import { apiFetch } from "../lib/api";

export default function Dashboard() {
  const { appUser, token } = useAuth();
  const { t } = useTranslation();
  const [myWishes, setMyWishes] = useState<any[]>([]);
  const [partnerWishes, setPartnerWishes] = useState<any[]>([]);
  const [activeTab, setActiveTab] = useState<"partner" | "mine">("partner");
  
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!appUser?.uid || !token) return;

    apiFetch('/api/wishes', {
      headers: { 'Authorization': `Bearer ${token}` }
    })
      .then(res => res.json())
      .then(data => {
        const list = Array.isArray(data) ? data : [];
        const myW = [];
        const partnerW = [];
        for (const w of list) {
          if (w.creatorId === appUser.uid) myW.push(w);
          else partnerW.push(w);
        }
        
        const sortWishes = (wishesList: any[]) => {
          wishesList.sort((a, b) => {
            const priorityScore: Record<string, number> = { 'High': 3, 'Medium': 2, 'Low': 1 };
            const pA = priorityScore[a.priority] || 0;
            const pB = priorityScore[b.priority] || 0;
            if (pA !== pB) return pB - pA;
            return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
          });
        };
        
        sortWishes(myW);
        sortWishes(partnerW);
        setMyWishes(myW);
        setPartnerWishes(partnerW);
        setLoading(false);
      })
      .catch(err => {
        console.error(err);
        setLoading(false);
      });

  }, [appUser, token]);

  const wishes = activeTab === "partner" ? partnerWishes : myWishes;

  if (loading) {
    return <div className="text-center py-20 text-sand-500 font-medium">{t("loading")}</div>;
  }

  return (
    <div className="space-y-6">
      <div className="flex gap-4 border-b border-sand-200">
        <button
          className={cn(
            "flex-1 sm:flex-none pb-3 text-sm font-bold uppercase tracking-widest transition-colors relative text-center",
            activeTab === "partner" ? "text-brown-800" : "text-sand-700 hover:text-brown-900"
          )}
          onClick={() => setActiveTab("partner")}
        >
          {t("tab_partner")}
          {activeTab === "partner" && (
            <div className="absolute bottom-[-1px] left-0 right-0 h-1 bg-tan-500 rounded-t-full" />
          )}
        </button>
        <button
          className={cn(
            "flex-1 sm:flex-none pb-3 text-sm font-bold uppercase tracking-widest transition-colors relative text-center",
            activeTab === "mine" ? "text-brown-800" : "text-sand-700 hover:text-brown-900"
          )}
          onClick={() => setActiveTab("mine")}
        >
          {t("tab_mine")}
          {activeTab === "mine" && (
            <div className="absolute bottom-[-1px] left-0 right-0 h-1 bg-tan-500 rounded-t-full" />
          )}
        </button>
      </div>

      <div className="grid gap-4">
        {wishes.length === 0 ? (
          <div className="text-center py-12 text-sand-700 bg-white rounded-2xl border border-sand-200 shadow-sm">
            <Heart className="w-12 h-12 mx-auto text-sand-200 mb-4" />
            <p className="font-medium">{t("no_wishes")}</p>
            {activeTab === "mine" && (
              <Link to="/wishes/new" className="text-tan-500 font-bold uppercase tracking-widest text-[11px] hover:underline mt-4 inline-block">
                {t("create_first_wish")}
              </Link>
            )}
          </div>
        ) : (
          wishes.map((wish) => (
            <Link
              key={wish.id}
              to={`/wishes/${wish.id}`}
              className={cn(
                "bg-white p-5 rounded-2xl shadow-sm border border-sand-200 hover:shadow-md transition-shadow group flex flex-col relative overflow-hidden",
                wish.priority === 'Low' || wish.status === 'fulfilled' ? 'opacity-80 hover:opacity-100' : ''
              )}
            >
              {wish.priority === 'High' && wish.status !== 'fulfilled' && (
                <div className="absolute top-0 left-0 w-1 h-full bg-[#E67E22]"></div>
              )}
              {wish.priority === 'Medium' && wish.status !== 'fulfilled' && (
                <div className="absolute top-0 left-0 w-1 h-full bg-sage-500"></div>
              )}
              
              <div className="flex justify-between items-start mb-3">
                <div>
                  <div className="flex gap-2 mb-2">
                    <span className={cn(
                      "px-2 py-0.5 text-[10px] font-bold uppercase rounded border",
                      wish.status === 'fulfilled' ? 'bg-[#EAFAF1] text-[#27AE60] border-[#D4EFDF]' :
                      wish.status === 'in_progress' ? 'bg-[#FEF9E7] text-[#D4AC0D] border-[#F9E79F]' :
                      'bg-[#F4F6F7] text-[#566573] border-[#D5DBDB]'
                    )}>
                      {wish.status === "fulfilled" ? t("status_fulfilled") : wish.status === "in_progress" ? t("status_in_progress") : t("status_pending")}
                    </span>
                    {wish.priority && (
                      <span className={cn(
                        "px-2 py-0.5 text-[10px] font-bold uppercase rounded border",
                        wish.priority === 'High' ? 'bg-[#FDF2E9] text-[#E67E22] border-[#FADBD8]' :
                        wish.priority === 'Medium' ? 'bg-[#EAFAF1] text-sage-500 border-[#D5DBDB]' :
                        'bg-[#F5EEF8] text-[#8E44AD] border-[#EBDEF0]'
                      )}>
                        {wish.priority === "High" ? t("priority_high") : wish.priority === "Medium" ? t("priority_medium") : t("priority_low")}
                      </span>
                    )}
                  </div>
                  <h3 className="font-serif text-lg text-brown-800 group-hover:text-tan-500 transition-colors">
                    {wish.title}
                  </h3>
                  <div className="text-xs text-sand-700 mt-1 flex items-center gap-2">
                    <span className="font-medium">{format(wish.createdAt, "MMM d, yyyy")}</span>
                  </div>
                </div>
                {wish.tags && wish.tags.length > 0 && (
                  <div className="text-right flex flex-col items-end">
                    <span className="text-[10px] font-mono text-tan-500">
                      #{wish.tags[0].toUpperCase()}
                    </span>
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between text-xs text-sand-700 pt-3 border-t border-sand-100">
                <div className="flex items-center gap-4">
                  {wish.estimatedTime > 0 && (
                    <div className="flex items-center gap-1 font-medium">
                      <Clock className="w-4 h-4 opacity-70" />
                      {wish.estimatedTime} {t("hours")}
                    </div>
                  )}
                  {wish.estimatedCost > 0 && (
                    <div className="flex items-center gap-1 font-medium">
                      <DollarSign className="w-4 h-4 opacity-70" />
                      {wish.estimatedCost}
                    </div>
                  )}
                </div>
                
                {wish.category && (
                  <span className="font-bold uppercase tracking-widest text-[10px] opacity-70">
                    {wish.category}
                  </span>
                )}
              </div>
            </Link>
          ))
        )}
      </div>
    </div>
  );
}

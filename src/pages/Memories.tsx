import { useEffect, useState } from "react";
import { useAuth } from "../context/AuthContext";
import { useTranslation } from "react-i18next";
import { format } from "date-fns";
import { Heart, Search, EyeOff, Eye, LayoutGrid, Rows } from "lucide-react";
import { cn } from "../lib/utils";
import { apiFetch, resolveMediaUrl } from "../lib/api";

export default function Memories() {
  const { appUser, token } = useAuth();
  const { t } = useTranslation();
  const [memories, setMemories] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [layout, setLayout] = useState<"grid" | "list">("list");
  const [activeTab, setActiveTab] = useState<"shown" | "hidden">("shown");

  useEffect(() => {
    if (!token) return;
    apiFetch('/api/wishes/timeline/memories', {
      headers: { Authorization: `Bearer ${token}` }
    })
    .then(r => r.json())
    .then(data => {
      setMemories(Array.isArray(data) ? data : []);
      setLoading(false);
    })
    .catch(err => {
      console.error(err);
      setLoading(false);
    });
  }, [token]);

  const handleToggleMemoryVisibility = async (logId: string, currentStatus: boolean) => {
    if (!token) return;
    try {
      await apiFetch(`/api/wishes/logs/${logId}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${token}`
        },
        body: JSON.stringify({ showInMemories: !currentStatus ? 1 : 0 })
      });
      setMemories(mems => mems.map(m => m.id === logId ? { ...m, showInMemories: !currentStatus ? 1 : 0 } : m));
    } catch (e) {
      console.error("Failed to toggle memory", e);
    }
  };

  if (loading) {
    return <div className="text-center py-20 text-sand-500">{t("loading") || "Loading..."}</div>;
  }

  const displayedMemories = memories.filter(m => activeTab === 'shown' ? Boolean(m.showInMemories) : !m.showInMemories);

  return (
    <div className="space-y-6 pb-24 h-full">
      <div className="flex items-center justify-between mb-2 px-2">
        <h1 className="text-2xl font-serif font-bold text-brown-800 flex items-center gap-2">
          {t("nav_memories") || "Memories"}
          <Heart className="w-5 h-5 text-tan-500 fill-tan-500/20" />
        </h1>
        <div className="flex gap-2">
          <button 
            onClick={() => setLayout('list')}
            className={cn("p-2 rounded-xl transition-colors", layout === 'list' ? 'bg-brown-800 text-white' : 'bg-white text-sand-500 border border-sand-200')}
          >
            <Rows className="w-4 h-4" />
          </button>
          <button 
            onClick={() => setLayout('grid')}
            className={cn("p-2 rounded-xl transition-colors", layout === 'grid' ? 'bg-brown-800 text-white' : 'bg-white text-sand-500 border border-sand-200')}
          >
            <LayoutGrid className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div className="flex gap-4 border-b border-sand-200 px-2">
        <button
          className={cn("pb-2 text-sm font-bold uppercase tracking-wider transition-colors", activeTab === "shown" ? "text-brown-800 border-b-2 border-brown-800" : "text-sand-400 hover:text-sand-700")}
          onClick={() => setActiveTab("shown")}
        >
          {t("shown_in_memories")}
        </button>
        <button
          className={cn("pb-2 text-sm font-bold uppercase tracking-wider transition-colors", activeTab === "hidden" ? "text-brown-800 border-b-2 border-brown-800" : "text-sand-400 hover:text-sand-700")}
          onClick={() => setActiveTab("hidden")}
        >
          {t("hidden_in_memories")}
        </button>
      </div>

      {displayedMemories.length === 0 ? (
        <div className="text-center py-20 text-sand-700 bg-white rounded-2xl border border-sand-200 shadow-sm flex flex-col items-center justify-center">
          <Search className="w-12 h-12 text-sand-200 mb-4" />
          <p>{t("no_memories") || "No memories found here."}</p>
        </div>
      ) : (
        <div className={cn(
          "gap-4",
          layout === "grid" ? "grid grid-cols-2 md:grid-cols-3" : "flex flex-col space-y-6"
        )}>
          {displayedMemories.map(memory => {
            const isMine = memory.authorId === appUser?.uid;
            return (
              <div 
                key={memory.id} 
                className={cn(
                  "relative group overflow-hidden bg-white shadow-sm border border-sand-200",
                  layout === "grid" ? "rounded-2xl aspect-square" : "rounded-3xl p-4"
                )}
              >
                {/* Media */}
                <div className={cn(
                  "overflow-hidden rounded-xl relative",
                  layout === "grid" ? "w-full h-full" : "w-full max-h-[400px]"
                )}>
                  {memory.type === "image" ? (
                    <img src={resolveMediaUrl(memory.content)} alt="Memory" className="w-full h-full object-cover transition-transform duration-700 group-hover:scale-105" />
                  ) : (
                    <video src={resolveMediaUrl(memory.content)} controls playsInline className="w-full h-full object-cover bg-black" />
                  )}
                </div>

                {/* Meta details over the image if grid, below if list */}
                <div className={cn(
                  layout === "grid" ? "absolute bottom-0 left-0 right-0 p-3 bg-gradient-to-t from-black/60 to-transparent flex flex-col justify-end" : "mt-4 px-2"
                )}>
                  <div className={cn("text-[10px] font-bold uppercase tracking-wider mb-1", layout === "grid" ? "text-white/80" : "text-sand-500")}>
                    {format(new Date(memory.createdAt), "MMMM d, yyyy")}
                  </div>
                  <div className={cn("text-sm font-medium", layout === "grid" ? "text-white truncate" : "text-brown-800")}>
                    {isMine ? (t("you") || "You") : (t("partner") || "Partner")}
                  </div>
                </div>

                {isMine && (
                  <button
                    onClick={() => handleToggleMemoryVisibility(memory.id, Boolean(memory.showInMemories))}
                    title={activeTab === 'shown' ? (t("hide_from_memories") || "Hide from memory wall") : (t("show") || "Show")}
                    className={cn(
                      "absolute top-3 right-3 p-2 bg-white/80 backdrop-blur-md rounded-full text-sand-700 hover:text-brown-800 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity shadow-sm border border-white active:scale-95"
                    )}
                  >
                    {activeTab === 'shown' ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

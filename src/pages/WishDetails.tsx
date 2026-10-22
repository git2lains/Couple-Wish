import { useState, useEffect, useRef } from "react";
import { useDialog } from "../context/DialogContext";
import { useAuth } from "../context/AuthContext";
import { useParams, useNavigate } from "react-router-dom";
import { format } from "date-fns";
import { Image as ImageIcon, MessageCircle, AlertCircle, Video, ArrowLeft, Trash2 } from "lucide-react";
import { cn } from "../lib/utils";
import { useTranslation } from "react-i18next";
import { apiFetch, resolveMediaUrl } from "../lib/api";

export default function WishDetails() {
  const { id } = useParams<{ id: string }>();
  const { appUser, token } = useAuth();
  const { showAlert, showConfirm } = useDialog();
  const navigate = useNavigate();
  const { t } = useTranslation();

  const [wish, setWish] = useState<any>(null);
  const [logs, setLogs] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  
  const [isUpdatingStatus, setIsUpdatingStatus] = useState(false);
  const [logText, setLogText] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [uploadingMedia, setUploadingMedia] = useState(false);
  const [actualTime, setActualTime] = useState<string>("");
  const [actualCost, setActualCost] = useState<string>("");

  useEffect(() => {
    if (!id || !appUser || !token) return;

    let mounted = true;
    const fetchWishData = async () => {
      try {
        const resWish = await apiFetch(`/api/wishes/${id}`, {
          headers: { 'Authorization': `Bearer ${token}` }
        });
        if (resWish.ok) {
          const w = await resWish.json();
          if (mounted) setWish(w);
        } else {
          if (mounted) navigate("/");
        }

        const resLogs = await apiFetch(`/api/wishes/${id}/logs`, {
          headers: { 'Authorization': `Bearer ${token}` }
        });
        if (resLogs.ok) {
          const l = await resLogs.json();
          if (mounted) setLogs(l);
        }
      } catch (err) {
        console.error(err);
      } finally {
        if (mounted) setLoading(false);
      }
    };
    
    fetchWishData();
    // simple polling or rely on manual refresh for updates? We can poll.
    const interval = setInterval(fetchWishData, 5000);

    return () => {
      mounted = false;
      clearInterval(interval);
    };
  }, [id, appUser, token, navigate]);

  const initializedId = useRef<string | null>(null);

  useEffect(() => {
    if (wish && initializedId.current !== wish.id) {
      setActualTime(wish.actualTime !== null && wish.actualTime !== undefined ? wish.actualTime : (wish.estimatedTime || ""));
      setActualCost(wish.actualCost !== null && wish.actualCost !== undefined ? wish.actualCost : (wish.estimatedCost || ""));
      initializedId.current = wish.id;
    }
  }, [wish]);

  if (loading) return <div className="text-center py-20 text-gray-500">Loading wish...</div>;
  if (!wish) return null;

  const isCreator = appUser?.uid === wish.creatorId;

  const handleDelete = async () => {
    if (!id || !token || !isCreator) return;
    const confirmed = await showConfirm(t("are_you_sure_delete"));
    if (!confirmed) return;
    
    try {
      await apiFetch(`/api/wishes/${id}`, {
        method: 'DELETE',
        headers: {
          'Authorization': `Bearer ${token}`
        }
      });
      navigate('/');
    } catch (e) {
      console.error(e);
      await showAlert("Failed to delete.", "Error");
    }
  };

  const handleUpdateStatus = async (newStatus: string) => {
    if (!id || isUpdatingStatus || !token) return;
    if (newStatus === "fulfilled" && !isCreator) {
      await showAlert(t("creator_only_fulfill"), "Notice");
      return;
    }
    setIsUpdatingStatus(true);
    try {
      const payload: any = { status: newStatus };
      if (newStatus === "fulfilled") {
        payload.actualTime = actualTime !== "" ? Number(actualTime) : (wish.estimatedTime || 0);
        payload.actualCost = actualCost !== "" ? Number(actualCost) : (wish.estimatedCost || 0);
      }
      await apiFetch(`/api/wishes/${id}/status`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify(payload)
      });
      setWish(w => ({ 
        ...w, 
        status: newStatus,
        actualTime: newStatus === 'fulfilled' ? payload.actualTime : w.actualTime,
        actualCost: newStatus === 'fulfilled' ? payload.actualCost : w.actualCost
      }));
    } catch (e) {
      console.error(e);
      await showAlert("Failed to update status.", "Error");
    } finally {
      setIsUpdatingStatus(false);
    }
  };

  const handleUpdateActuals = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!id || !token) return;
    try {
      console.log("update actuals payload:", { 
          status: wish.status,
          actualTime: actualTime !== "" ? Number(actualTime) : undefined,
          actualCost: actualCost !== "" ? Number(actualCost) : undefined
        });
      const res = await apiFetch(`/api/wishes/${id}/status`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({ 
          status: wish.status,
          actualTime: actualTime !== "" ? Number(actualTime) : undefined,
          actualCost: actualCost !== "" ? Number(actualCost) : undefined
        })
      });
      const data = await res.json();
      if (res.ok) {
        setWish(w => ({ ...w, actualTime: actualTime !== "" ? Number(actualTime) : w.actualTime, actualCost: actualCost !== "" ? Number(actualCost) : w.actualCost }));
        await showAlert(t("saved") || "Saved!", t("success") || "Success");
      } else {
        await showAlert(data.error || "Failed to save.", t("error") || "Error");
      }
    }catch(e) {
      await showAlert("Failed to save.", t("error") || "Error");
    }
  };

  const updateLogVisibility = async (logId: string, isPublic: boolean) => {
    if (!token) return;
    try {
      await apiFetch(`/api/wishes/logs/${logId}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${token}`
        },
        body: JSON.stringify({ isPublic: isPublic ? 1 : 0 })
      });
      setLogs(logs.map(l => l.id === logId ? { ...l, isPublic: isPublic ? 1 : 0 } : l));
    } catch (e) {
      console.error(e);
    }
  };

  const handleCreateLog = async (type: "text" | "image" | "video", content: string) => {
    if (!id || !appUser || !token) return;
    const res = await apiFetch(`/api/wishes/${id}/logs`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify({ type, content })
    });
    if (res.ok) {
      const { id: newLogId } = await res.json();
      setLogs([...logs, {
        id: newLogId,
        wishId: id,
        authorId: appUser.uid,
        type,
        content,
        createdAt: Date.now()
      }]);
    }
  };

  const submitTextLog = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!logText.trim()) return;
    try {
      await handleCreateLog("text", logText.trim());
      setLogText("");
    } catch (e) {
      console.error(e);
      await showAlert("Failed to post log.", "Error");
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !id || !appUser || !token) return;

    const isVideo = file.type.startsWith("video/");
    const isImage = file.type.startsWith("image/");
    if (!isVideo && !isImage) {
      await showAlert("Please upload an image or video.", "Notice");
      return;
    }

    setUploadingMedia(true);
    try {
      const formData = new FormData();
      formData.append("file", file);

      const uploadRes = await apiFetch("/api/upload", {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${token}`
        },
        body: formData
      });

      if (!uploadRes.ok) {
        const err = await uploadRes.json();
        throw new Error(err.error || "Upload failed");
      }

      const { url } = await uploadRes.json();
      await handleCreateLog(isImage ? "image" : "video", url);

    } catch (e: any) {
      console.error(e);
      await showAlert(e.message || "Failed to upload media.", "Error");
    } finally {
      setUploadingMedia(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };


  return (
    <div className="space-y-6">
      <header className="flex items-center justify-between mb-4">
        <button onClick={() => navigate("/")} className="p-2 text-sand-700 hover:text-brown-800 transition-colors bg-white rounded-full shadow-sm border border-sand-200">
          <ArrowLeft className="w-5 h-5" />
        </button>
        {isCreator && (
          <button onClick={handleDelete} className="p-2 text-red-500 hover:text-red-700 transition-colors bg-white rounded-full shadow-sm border border-sand-200" title={t("delete_wish")}>
            <Trash2 className="w-5 h-5" />
          </button>
        )}
      </header>

      <div className="bg-white p-6 rounded-2xl border border-sand-200 shadow-sm relative overflow-hidden">
        {/* Status banner */}
        <div className={cn(
          "absolute top-0 left-0 right-0 h-1.5",
          wish.status === 'fulfilled' ? 'bg-[#27AE60]' :
          wish.status === 'in_progress' ? 'bg-[#E67E22]' :
          'bg-sand-200'
        )} />
        
        <h1 className="text-2xl font-serif font-bold text-brown-800 mt-2">{wish.title}</h1>
        {wish.description && <p className="text-sand-700 mt-2">{wish.description}</p>}
        
        <div className="flex flex-wrap gap-2 mt-4">
          <div className="text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded border border-sand-200 bg-sand-50 text-sand-700">
            {wish.status === 'fulfilled' ? t('status_fulfilled') : wish.status === 'in_progress' ? t('status_in_progress') : t('status_pending')}
          </div>
          <div className="text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded border border-tan-500/30 bg-tan-500/10 text-brown-800">
            {t(`cat_${wish.category}`) || wish.category}
          </div>
          <div className="text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded border border-[#E67E22]/30 bg-[#E67E22]/10 text-[#E67E22]">
            {wish.priority === 'High' ? t('priority_high') : wish.priority === 'Medium' ? t('priority_medium') : t('priority_low')}
          </div>
        </div>

        {/* Display expected ones if not fulfilled yet OR if no actuals provided */}
        <div className="mt-4 grid grid-cols-2 gap-4 text-sm text-sand-700">
          <div>
            <span className="font-bold text-brown-800">{wish.actualTime != null ? wish.actualTime : wish.estimatedTime}</span> {t('hours')}
            <div className="text-[10px] uppercase tracking-wider">{wish.actualTime != null ? t('actual_time') : t('wish_time')}</div>
          </div>
          <div>
            <span className="font-bold text-brown-800">${wish.actualCost != null ? Number(wish.actualCost).toFixed(2) : Number(wish.estimatedCost).toFixed(2)}</span>
            <div className="text-[10px] uppercase tracking-wider">{wish.actualCost != null ? t('actual_cost') : t('wish_cost')}</div>
          </div>
        </div>

        {!isCreator && wish.status !== 'pending' && (
          <form onSubmit={handleUpdateActuals} className="mt-6 p-4 bg-sand-50 rounded-xl border border-sand-200">
            <h3 className="text-sm font-bold text-brown-800 mb-3">{t("confirm_fulfillment")}</h3>
            <div className="grid grid-cols-2 gap-4 mb-3">
              <div>
                <label className="block text-[10px] uppercase tracking-wider text-sand-700 mb-1">{t('actual_time')}</label>
                <input type="number" required min="0" value={actualTime} onChange={e => setActualTime(e.target.value)} className="w-full px-3 py-2 border border-sand-200 rounded-lg text-sm bg-white" />
              </div>
              <div>
                <label className="block text-[10px] uppercase tracking-wider text-sand-700 mb-1">{t('actual_cost')}</label>
                <input type="number" required min="0" step="0.01" value={actualCost} onChange={e => setActualCost(e.target.value)} className="w-full px-3 py-2 border border-sand-200 rounded-lg text-sm bg-white" />
              </div>
            </div>
            <button type="submit" className="w-full py-2 bg-brown-800 hover:bg-brown-900 text-white rounded-lg text-sm font-medium transition-colors">
              {t("save_statistics") || "Save Statistics"}
            </button>
          </form>
        )}

        {/* Change status actions - Fulfiller can start/finish, Creator can only finish or it's shared? 
            Based on rules: partner can update status. Creator can update all except partner can only update status. */}
        <div className="mt-6 pt-4 border-t border-sand-200 flex gap-3">
          {wish.status === 'pending' && !isCreator && (
            <button 
              onClick={() => handleUpdateStatus('in_progress')}
              disabled={isUpdatingStatus}
              className="px-4 py-2 bg-tan-500 text-white rounded-xl text-sm font-medium hover:bg-tan-600 focus:ring-2 focus:ring-tan-500"
            >
              {t("mark_in_progress") || "Mark In Progress"}
            </button>
          )}
          {wish.status === 'in_progress' && isCreator && (
            <button 
              onClick={() => handleUpdateStatus('fulfilled')}
              disabled={isUpdatingStatus}
              className="px-4 py-2 bg-sage-500 text-white rounded-xl text-sm font-medium hover:bg-sage-600 focus:ring-2 focus:ring-sage-500"
            >
              {t("mark_fulfilled")}
            </button>
          )}
        </div>
      </div>

      {/* Fulfillment Logs / Memories */}
      <div className="bg-white rounded-2xl border border-sand-200 shadow-sm p-6">
        <h2 className="text-lg font-serif font-bold text-brown-800 mb-4">{t("fulfillment_logs") || "Memories & Progress"}</h2>
        
        <div className="space-y-6 mb-8">
          {logs.length === 0 ? (
            <div className="text-sand-700 text-sm italic py-4">{t("no_moments") || "No moments recorded yet."}</div>
          ) : (
            logs.map(log => {
              const isMine = log.authorId === appUser.uid;
              
              if (log.isHiddenForPartner) {
                 return (
                   <div key={log.id} className="flex flex-col mr-auto items-start max-w-[85%]">
                     <span className="text-[10px] text-sand-700 mb-1 px-1">{t("partner") || "Partner"} • {format(new Date(log.createdAt), "h:mm a, MMM d")}</span>
                     <div className="px-4 py-3 rounded-2xl bg-sand-100 text-sand-500 italic rounded-tl-sm text-sm border border-sand-200">
                       {t("secret_message")}
                     </div>
                   </div>
                 );
              }

              return (
                <div key={log.id} className={cn("flex flex-col max-w-[85%]", isMine ? "ml-auto items-end" : "mr-auto items-start")}>
                  <div className="flex items-center gap-2 mb-1 px-1">
                    <span className="text-[10px] text-sand-700">
                      {isMine ? (t("you") || "You") : (t("partner") || "Partner")} • {format(new Date(log.createdAt), "h:mm a, MMM d")}
                    </span>
                    {isMine && wish.status !== 'fulfilled' && (
                       <button onClick={() => updateLogVisibility(log.id, !log.isPublic)} className="text-[10px] underline text-tan-500 hover:text-tan-600">
                         {log.isPublic ? (t("msg_is_showing") || "msg is showing now") : (t("msg_is_hidden") || "msg is hidden now")}
                       </button>
                    )}
                  </div>
                  
                  {log.type === "text" && (
                    <div className={cn("px-4 py-3 rounded-2xl", isMine ? "bg-brown-800 text-white rounded-tr-sm" : "bg-sand-100 text-brown-900 rounded-tl-sm")}>
                      {log.content}
                    </div>
                  )}
                  
                  {log.type === "image" && (
                    <div className={cn("rounded-2xl overflow-hidden border", isMine ? "border-brown-800" : "border-sand-200")}>
                      <img src={resolveMediaUrl(log.content)} alt="Memory" className="max-w-full h-auto object-cover max-h-64" />
                    </div>
                  )}

                  {log.type === "video" && (
                    <div className={cn("rounded-2xl overflow-hidden border", isMine ? "border-brown-800" : "border-sand-200")}>
                      <video src={resolveMediaUrl(log.content)} controls playsInline className="max-w-full h-auto max-h-64 bg-black" />
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        {/* Input area */}
        <div className="border-t border-sand-200 pt-4 flex gap-2">
          <input
            type="file"
            accept="image/*,video/*"
            className="hidden"
            ref={fileInputRef}
            onChange={handleFileUpload}
          />
          <button 
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={uploadingMedia}
            className="flex items-center justify-center w-12 h-12 bg-sand-50 text-sand-700 hover:text-brown-800 hover:bg-sand-100 rounded-xl transition-colors shrink-0"
          >
            {uploadingMedia ? <div className="w-5 h-5 border-2 border-sand-700 border-t-transparent rounded-full animate-spin" /> : <ImageIcon className="w-5 h-5" />}
          </button>
          
          <form onSubmit={submitTextLog} className="flex-1 flex gap-2">
            <input
              type="text"
              placeholder={t("leave_a_message") || "Leave a message or memory..."}
              className="flex-1 px-4 py-2 bg-sand-50 border border-sand-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-brown-800"
              value={logText}
              onChange={(e) => setLogText(e.target.value)}
            />
            <button 
              type="submit"
              disabled={!logText.trim()}
              className="px-4 py-2 bg-brown-800 hover:bg-brown-900 disabled:opacity-50 text-white rounded-xl font-medium transition-colors"
            >
              {t("send") || "Send"}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}

import { useEffect, useState, useRef } from "react";
import { useAuth } from "../context/AuthContext";
import { useDialog } from "../context/DialogContext";
import { useTranslation } from "react-i18next";
import { Lock, Unlock, MessageCircle, Image as ImageIcon, Video, Plus, Heart, Trash2 } from "lucide-react";
import { format } from "date-fns";
import { apiFetch, resolveMediaUrl } from "../lib/api";

export default function Secrets() {
  const { appUser, token } = useAuth();
  const { showAlert, showConfirm } = useDialog();
  const { t } = useTranslation();
  
  const [secrets, setSecrets] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  
  const [myTime, setMyTime] = useState(0); 
  // myTime is how many hours *I* have fulfilled for *them*. 
  // It's used to unlock secrets where I am the target (they wrote it for me).
  
  const [showAddForm, setShowAddForm] = useState(false);
  const [newContent, setNewContent] = useState("");
  const [reqTime, setReqTime] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [uploadingMedia, setUploadingMedia] = useState(false);

  useEffect(() => {
    if (!token || !appUser) return;
    
    // Fetch stats to get myTime
    const fetchStats = async () => {
      try {
        const res = await apiFetch('/api/statistics', {
          headers: { 'Authorization': `Bearer ${token}` }
        });
        if (res.ok) {
          const data = await res.json();
          setMyTime(data.myTime || 0); // hours I fulfilled for them
        }
      } catch (e) {
        console.error(e);
      }
    };
    
    // Fetch secrets
    const fetchSecrets = async () => {
      try {
        const res = await apiFetch('/api/secrets', {
          headers: { 'Authorization': `Bearer ${token}` }
        });
        if (res.ok) {
          const data = await res.json();
          setSecrets(Array.isArray(data) ? data : []);
        }
      } catch (e) {
        console.error(e);
      } finally {
        setLoading(false);
      }
    };

    fetchStats();
    fetchSecrets();
  }, [token, appUser]);

  const handleCreateSecret = async (type: "text" | "image" | "video", finalContent: string) => {
    if (!token) return;
    try {
      const parsedReqTime = parseFloat(reqTime) || 0;
      
      const res = await apiFetch('/api/secrets', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({ type, content: finalContent, requirementTime: parsedReqTime })
      });
      if (res.ok) {
        const newSecret = await res.json();
        setSecrets(prev => [newSecret, ...prev]);
        setShowAddForm(false);
        setNewContent("");
        setReqTime("");
      } else {
        const data = await res.json();
        await showAlert(data.error || "Failed to create secret", "Error");
      }
    } catch (e: any) {
      await showAlert("Failed to create secret", "Error");
    }
  };

  const submitTextSecret = () => {
    if (!newContent.trim()) return;
    handleCreateSecret("text", newContent.trim());
  };

  const handleDeleteSecret = async (id: string) => {
    if (!token) return;
    const confirmed = await showConfirm(t("are_you_sure_delete") || "Are you sure you want to delete this secret?");
    if (!confirmed) return;

    try {
      const res = await apiFetch(`/api/secrets/${id}`, {
        method: 'DELETE',
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (res.ok) {
        setSecrets(prev => prev.filter(s => s.id !== id));
      } else {
        const data = await res.json();
        await showAlert(data.error || "Failed to delete secret", "Error");
      }
    } catch (e: any) {
      await showAlert("Failed to delete secret", "Error");
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !token) return;

    const isVideo = file.type.startsWith("video/");
    const isImage = file.type.startsWith("image/");
    if (!isVideo && !isImage) {
      await showAlert("Please upload an image or video.", "Notice");
      return;
    }

    setUploadingMedia(true);
    try {
      const formData = new FormData();
      formData.append('file', file);
      const uploadRes = await apiFetch('/api/upload', {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${token}` },
        body: formData
      });

      if (!uploadRes.ok) {
        throw new Error("Upload failed");
      }

      const { url } = await uploadRes.json();
      await handleCreateSecret(isImage ? "image" : "video", url);
    } catch (e: any) {
      console.error(e);
      await showAlert(e.message || "Failed to upload media.", "Error");
    } finally {
      setUploadingMedia(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  if (loading) return <div className="text-center py-20 text-sand-500">Loading...</div>;

  return (
    <div className="space-y-6 pb-24">
      <header className="px-2 mb-6">
        <h1 className="text-2xl font-serif font-bold text-brown-800 flex items-center gap-2">
          {t("secret_messages")} <Heart className="w-5 h-5 text-red-500 fill-current" />
        </h1>
        <p className="text-sm text-sand-600 mt-2">
          {t("secret_messages_desc")}
        </p>
      </header>

      {!showAddForm && (
        <button
          onClick={() => setShowAddForm(true)}
          className="w-full bg-sand-200 hover:bg-sand-300 text-brown-800 font-medium py-4 rounded-xl flex items-center justify-center gap-2 transition-colors border border-sand-300 border-dashed"
        >
          <Plus className="w-5 h-5" />
          {t("add_secret")}
        </button>
      )}

      {showAddForm && (
        <div className="bg-white p-5 rounded-2xl border border-sand-200 shadow-sm space-y-4">
          <h2 className="text-sm font-bold uppercase tracking-wider text-brown-800">{t("create_secret_title")}</h2>
          
          <div>
            <label className="block text-[10px] font-semibold uppercase tracking-wider text-sand-700 mb-1">
               {t("unlock_time_req")}
            </label>
            <input
              type="number"
              min="0"
              step="0.5"
              className="w-full px-4 py-3 bg-sand-50 border border-sand-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-brown-800 text-sm"
              value={reqTime}
              onChange={(e) => setReqTime(e.target.value)}
              placeholder="0"
            />
          </div>

          <div>
            <textarea
              className="w-full px-4 py-3 bg-sand-50 border border-sand-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-brown-800 text-sm resize-none"
              rows={3}
              placeholder={t("leave_a_message") as string}
              value={newContent}
              onChange={(e) => setNewContent(e.target.value)}
            />
          </div>
          
          <div className="flex gap-2">
            <button
              onClick={submitTextSecret}
              disabled={!newContent.trim() || reqTime === ""}
              className="flex-1 bg-brown-800 hover:bg-brown-900 disabled:opacity-50 text-white font-medium py-3 rounded-xl transition-colors text-sm"
            >
              {t("save_secret")}
            </button>
            <div className="flex bg-sand-50 border border-sand-200 rounded-xl p-1 relative overflow-hidden">
              <input type="file" accept="video/*,image/*" className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10" title="Upload Media" ref={fileInputRef} onChange={handleFileUpload} disabled={reqTime==="" || uploadingMedia} />
              <button disabled className="px-4 text-sand-700 disabled:opacity-50 flex items-center justify-center relative z-0">
                {uploadingMedia ? <div className="w-4 h-4 rounded-full border-2 border-brown-800 border-t-transparent animate-spin mr-1"/> : <ImageIcon className="w-5 h-5" />}
              </button>
            </div>
            <button onClick={() => setShowAddForm(false)} className="px-4 py-3 bg-sand-100 hover:bg-sand-200 text-brown-800 rounded-xl text-sm font-medium transition-colors">
              Cancel
            </button>
          </div>
        </div>
      )}

      <div className="space-y-4">
        {secrets.length === 0 && !showAddForm && (
          <div className="text-center py-10 bg-white rounded-2xl border border-sand-200 text-sand-500 text-sm italic">
            {t("no_secrets_yet")}
          </div>
        )}

        {secrets.map((secret) => {
          const isMine = secret.authorId === appUser?.uid;
          
          let locked = false;
          let unlockConditionDisplay = "";

          if (isMine) {
            // My secret for partner. We just show what the condition is, but don't lock it for the author.
            unlockConditionDisplay = t("unlock_time_req") + ": " + secret.requirementTime + "h";
          } else {
            // Partner's secret for me. Need to check if I have fulfilled enough hours for them.
            if (myTime < secret.requirementTime) {
              locked = true;
              unlockConditionDisplay = (t("secret_locked") as string).replace("{{hours}}", String(secret.requirementTime));
            } else {
              unlockConditionDisplay = t("secret_unlocked");
            }
          }

          return (
            <div key={secret.id} className={["bg-white rounded-2xl p-5 border shadow-sm relative overflow-hidden", isMine ? "border-sand-200" : (locked ? "border-sand-200 bg-sand-50" : "border-rose-200 bg-rose-50/50")].join(" ")}>
              
              <div className="flex items-center justify-between mb-3 border-b border-sand-100 pb-2">
                <span className="text-xs font-bold uppercase tracking-wider text-brown-800">
                  {isMine ? (t("you") + " -> " + t("partner")) : (t("partner") + " -> " + t("you"))}
                </span>
                <div className="flex items-center gap-3">
                  <span className="text-[10px] text-sand-500">
                    {format(new Date(secret.createdAt), 'PP p')}
                  </span>
                  {isMine && (
                    <button
                      onClick={() => handleDeleteSecret(secret.id)}
                      className="text-sand-400 hover:text-red-500 transition-colors"
                      title="Delete secret"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>

              {locked ? (
                <div className="flex flex-col items-center justify-center py-6 text-sand-500">
                  <Lock className="w-8 h-8 mb-3 opacity-50" />
                  <p className="text-xs font-medium text-center">{unlockConditionDisplay}</p>
                </div>
              ) : (
                <div className="py-2">
                  {!isMine && (
                     <div className="inline-block px-2 py-1 bg-rose-100 text-rose-800 text-[10px] uppercase font-bold tracking-wider rounded-lg mb-3">
                       {unlockConditionDisplay}
                     </div>
                  )}
                  {isMine && (
                    <div className="inline-block px-2 py-1 bg-sand-100 text-sand-700 text-[10px] uppercase font-bold tracking-wider rounded-lg mb-3">
                       {unlockConditionDisplay}
                    </div>
                  )}

                  {secret.type === 'text' && (
                    <p className="text-sm text-brown-900 whitespace-pre-wrap">{secret.content}</p>
                  )}
                  {secret.type === 'image' && (
                    <img src={resolveMediaUrl(secret.content)} alt="secret" className="w-full rounded-xl" />
                  )}
                  {secret.type === 'video' && (
                    <video src={resolveMediaUrl(secret.content)} controls playsInline className="w-full rounded-xl bg-black" />
                  )}
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  );
}

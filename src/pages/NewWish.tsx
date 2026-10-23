import { useState } from "react";
import { useAuth } from "../context/AuthContext";
import { useDialog } from "../context/DialogContext";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { apiFetch } from "../lib/api";

export default function NewWish() {
  const { appUser, token } = useAuth();
  const { showAlert } = useDialog();
  const navigate = useNavigate();
  const { t } = useTranslation();
  const [loading, setLoading] = useState(false);

  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState("Birthday Surprise");
  const [tags, setTags] = useState("");
  const [priority, setPriority] = useState("Medium");
  const [estimatedTime, setEstimatedTime] = useState("");
  const [estimatedCost, setEstimatedCost] = useState("");

  const categories = ["Birthday Surprise", "Travel Plan", "Learning Goal", "Gift", "Experience", "Other"];
  const priorities = ["High", "Medium", "Low"];

  const getCategoryLabel = (c: string) => {
    if (c === "Birthday Surprise") return t("cat_birthday");
    if (c === "Travel Plan") return t("cat_travel");
    if (c === "Learning Goal") return t("cat_learning");
    if (c === "Experience") return t("cat_experience");
    if (c === "Gift") return t("cat_gift");
    if (c === "Other") return t("cat_other");
    // Extra fallback for other types
    if (c === "Physical Touch") return t("cat_physical");
    if (c === "Act of Service") return t("cat_act_of_service");
    if (c === "Quality Time") return t("cat_quality_time");
    if (c === "Words of Affirmation") return t("cat_words");
    return c;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!appUser || !appUser.partnerId || !token) return;

    setLoading(true);
    try {
      const tagsList = tags.split(",").map(t => t.trim()).filter(t => t.length > 0).slice(0, 5);

      const res = await apiFetch('/api/wishes', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({
          title,
          description,
          category,
          tags: tagsList,
          priority,
          estimatedTime: estimatedTime ? parseFloat(estimatedTime) : 0,
          estimatedCost: estimatedCost ? parseFloat(estimatedCost) : 0,
        })
      });

      if (res.ok) {
        navigate("/");
      } else {
        const data = await res.json().catch(() => ({}));
        if (res.status === 401 || res.status === 403) {
          await showAlert(data.error || t("session_expired") || "Session expired. Please log in again.", "Error");
        } else {
          await showAlert(data.error || "Failed to add wish.", "Error");
        }
      }
    } catch (error) {
      console.error("Failed to add wish:", error);
      await showAlert("Failed to add wish. Check your connection or permissions.", "Error");
    } finally {
      setLoading(false);
    }
  };

  const getPriorityLabel = (p: string) => {
    if (p === "High") return t("priority_high");
    if (p === "Medium") return t("priority_medium");
    if (p === "Low") return t("priority_low");
    return p;
  };

  return (
    <div className="bg-white p-6 rounded-2xl shadow-sm border border-sand-200">
      <h1 className="text-2xl font-serif font-bold text-brown-800 mb-6">{t("create_new_wish")}</h1>
      <form onSubmit={handleSubmit} className="space-y-5">
        <div>
          <label className="block text-xs font-semibold uppercase tracking-wider text-sand-700 mb-1">{t("wish_title")}</label>
          <input
            type="text"
            required
            maxLength={100}
            className="w-full px-4 py-3 bg-sand-50 border border-sand-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-brown-800"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </div>
        
        <div>
          <label className="block text-xs font-semibold uppercase tracking-wider text-sand-700 mb-1">{t("wish_desc")}</label>
          <textarea
            rows={3}
            maxLength={1000}
            className="w-full px-4 py-3 bg-sand-50 border border-sand-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-brown-800 resize-none"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-sand-700 mb-1">{t("wish_category")}</label>
            <select
              className="w-full px-4 py-3 bg-sand-50 border border-sand-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-brown-800 text-base"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
            >
              {categories.map(c => <option key={c} value={c}>{getCategoryLabel(c)}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-sand-700 mb-1">{t("wish_priority")}</label>
            <select
              className="w-full px-4 py-3 bg-sand-50 border border-sand-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-brown-800 text-base"
              value={priority}
              onChange={(e) => setPriority(e.target.value)}
            >
              {priorities.map(p => <option key={p} value={p}>{getPriorityLabel(p)}</option>)}
            </select>
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold uppercase tracking-wider text-sand-700 mb-1">{t("wish_tags")}</label>
          <input
            type="text"
            placeholder={t("tags_placeholder") || "e.g. Romantic, Practical, LongTerm"}
            className="w-full px-4 py-3 bg-sand-50 border border-sand-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-brown-800"
            value={tags}
            onChange={(e) => setTags(e.target.value)}
          />
        </div>

        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-sand-700 mb-1">{t("wish_time")}</label>
            <input
              type="number"
              min="0"
              step="0.5"
              className="w-full px-4 py-3 bg-sand-50 border border-sand-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-brown-800"
              value={estimatedTime}
              onChange={(e) => setEstimatedTime(e.target.value)}
            />
          </div>
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-sand-700 mb-1">{t("wish_cost")}</label>
            <input
              type="number"
              min="0"
              className="w-full px-4 py-3 bg-sand-50 border border-sand-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-brown-800"
              value={estimatedCost}
              onChange={(e) => setEstimatedCost(e.target.value)}
            />
          </div>
        </div>

        <button
          type="submit"
          disabled={loading}
          className="w-full bg-brown-800 hover:bg-brown-900 disabled:opacity-50 text-white font-medium py-3 rounded-xl transition-colors mt-4"
        >
          {loading ? t("saving") : t("save_wish")}
        </button>
      </form>
    </div>
  );
}

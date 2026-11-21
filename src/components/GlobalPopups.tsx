import { useEffect, useState } from "react";
import { useAuth } from "../context/AuthContext";
import { useTranslation } from "react-i18next";
import { motion, AnimatePresence } from "motion/react";
import { Key, AlertCircle, Copy, Check } from "lucide-react";
import { apiFetch } from "../lib/api";

export function GlobalPopups() {
  const { token, appUser, login } = useAuth();
  const { t } = useTranslation();
  
  const [recoveryKey, setRecoveryKey] = useState<string | null>(null);
  const [showRecoveryModal, setShowRecoveryModal] = useState(false);
  const [copiedRecovery, setCopiedRecovery] = useState(false);

  const [pendingRequest, setPendingRequest] = useState<any>(null);
  const [generatedCode, setGeneratedCode] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);
  const [showPartnerModal, setShowPartnerModal] = useState(false);
  const [partnerActionLoading, setPartnerActionLoading] = useState(false);

  useEffect(() => {
    if (!token || !appUser) return;

    // Check recovery key
    apiFetch('/api/auth/recovery-key/check', {
      headers: { Authorization: `Bearer ${token}` }
    })
    .then(res => res.json())
    .then(data => {
      if (data && data.hasKey === false) {
        // Generate new key
        apiFetch('/api/auth/recovery-key/generate', {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` }
        })
        .then(res => res.json())
        .then(genData => {
          if (genData.key) {
            setRecoveryKey(genData.key);
            setShowRecoveryModal(true);
          }
          if (genData.token && appUser) {
            login(genData.token, appUser);
          }
        });
      }
    })
    .catch(console.error);

    // Check pending partner requests
    apiFetch('/api/auth/forgot-password/pending', {
      headers: { Authorization: `Bearer ${token}` }
    })
    .then(res => res.json())
    .then(data => {
      if (Array.isArray(data) && data.length > 0) {
        setPendingRequest(data[0]);
        setShowPartnerModal(true);
      }
    })
    .catch(console.error);
    
  }, [token, appUser]);

  const closePartnerModal = () => {
    setShowPartnerModal(false);
    setPendingRequest(null);
    setGeneratedCode(null);
    setCopiedCode(false);
  };

  const handleApprovePartner = async () => {
    if (!pendingRequest || partnerActionLoading) return;
    setPartnerActionLoading(true);
    try {
      const res = await apiFetch('/api/auth/forgot-password/approve', {
        method: 'POST',
        headers: { 
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}` 
        },
        body: JSON.stringify({ requestId: pendingRequest.id })
      });
      const data = await res.json();
      if (res.ok && data.code) {
        setGeneratedCode(data.code);
      } else {
        closePartnerModal();
      }
    } catch (err) {
      console.error(err);
    } finally {
      setPartnerActionLoading(false);
    }
  };

  const handleRejectPartner = async () => {
    if (!pendingRequest || partnerActionLoading) {
      closePartnerModal();
      return;
    }
    setPartnerActionLoading(true);
    try {
      await apiFetch('/api/auth/forgot-password/reject', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ requestId: pendingRequest.id })
      });
    } catch (err) {
      console.error(err);
    } finally {
      setPartnerActionLoading(false);
      closePartnerModal();
    }
  };

  const copyToClipboard = (text: string, type: 'recovery' | 'code') => {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text);
    } else {
      const textArea = document.createElement("textarea");
      textArea.value = text;
      // Avoid scrolling to bottom
      textArea.style.top = "0";
      textArea.style.left = "0";
      textArea.style.position = "fixed";
      document.body.appendChild(textArea);
      textArea.focus();
      textArea.select();
      try {
        document.execCommand('copy');
      } catch (err) {
        console.error('Fallback: Oops, unable to copy', err);
      }
      document.body.removeChild(textArea);
    }

    if (type === 'recovery') {
      setCopiedRecovery(true);
      setTimeout(() => setCopiedRecovery(false), 2000);
    } else {
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 2000);
    }
  };

  return (
    <>
      <AnimatePresence>
        {showRecoveryModal && recoveryKey && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-brown-900/40 backdrop-blur-sm">
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 10 }}
              className="bg-white rounded-3xl p-6 w-full max-w-sm shadow-xl border border-sand-200 relative overflow-hidden"
            >
              <div className="flex items-start gap-4">
                <div className="shrink-0 p-3 bg-sand-100 rounded-full text-brown-800">
                  <Key className="w-6 h-6" />
                </div>
                <div>
                  <h3 className="text-lg font-bold text-brown-900 leading-tight">
                    {t("new_recovery_key_title")}
                  </h3>
                  <p className="mt-2 text-sm text-sand-700 leading-relaxed">
                    {t("new_recovery_key_desc")}
                  </p>
                </div>
              </div>
              <div className="mt-6 bg-sand-50 p-4 rounded-xl border border-sand-200 flex flex-col items-center gap-3">
                <span className="font-mono text-lg font-bold tracking-widest text-brown-900 break-all text-center">
                  {recoveryKey}
                </span>
                <button
                  onClick={() => copyToClipboard(recoveryKey, 'recovery')}
                  className="flex items-center gap-2 px-4 py-2 bg-white border border-sand-200 rounded-lg text-sm font-medium hover:bg-sand-100 transition-colors"
                >
                  {copiedRecovery ? <Check className="w-4 h-4 text-green-600" /> : <Copy className="w-4 h-4" />}
                  {copiedRecovery ? t("copied") : t("copy")}
                </button>
              </div>
              <div className="mt-6 flex justify-end">
                <button
                  onClick={() => setShowRecoveryModal(false)}
                  className="px-5 py-2.5 rounded-xl font-medium text-sm text-white bg-brown-800 hover:bg-brown-900 transition-colors shadow-sm w-full"
                >
                  {t("agree") || "OK"}
                </button>
              </div>
            </motion.div>
          </div>
        )}

        {showPartnerModal && pendingRequest && !generatedCode && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-brown-900/40 backdrop-blur-sm">
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 10 }}
              className="bg-white rounded-3xl p-6 w-full max-w-sm shadow-xl border border-sand-200 relative overflow-hidden"
            >
              <div className="flex items-start gap-4">
                <div className="shrink-0 p-3 bg-red-100 rounded-full text-red-600">
                  <AlertCircle className="w-6 h-6" />
                </div>
                <div>
                  <h3 className="text-lg font-bold text-brown-900 leading-tight">
                    {t("partner_assist_popup_title")}
                  </h3>
                  <p className="mt-2 text-sm text-sand-700 leading-relaxed font-bold">
                    {t("partner_assist_popup_subtext")}
                  </p>
                  <p className="mt-1 text-xs text-sand-500">
                    {pendingRequest.userEmail}
                  </p>
                </div>
              </div>
              <div className="mt-6 flex justify-end gap-3">
                <button
                  onClick={handleRejectPartner}
                  disabled={partnerActionLoading}
                  className="px-5 py-2.5 rounded-xl font-medium text-sm text-brown-700 bg-sand-100 hover:bg-sand-200 disabled:opacity-50 transition-colors"
                >
                  {t("cancel") || "Cancel"}
                </button>
                <button
                  onClick={handleApprovePartner}
                  disabled={partnerActionLoading}
                  className="px-5 py-2.5 rounded-xl font-medium text-sm text-white bg-brown-800 hover:bg-brown-900 disabled:opacity-50 transition-colors shadow-sm"
                >
                  {t("agree")}
                </button>
              </div>
            </motion.div>
          </div>
        )}

        {showPartnerModal && generatedCode && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-brown-900/40 backdrop-blur-sm">
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 10 }}
              className="bg-white rounded-3xl p-6 w-full max-w-sm shadow-xl border border-sand-200 relative overflow-hidden"
            >
              <div className="flex flex-col items-center text-center">
                <div className="w-16 h-16 bg-green-100 rounded-full flex items-center justify-center text-green-600 mb-4">
                  <Check className="w-8 h-8" />
                </div>
                <h3 className="text-xl font-bold text-brown-900 leading-tight mb-2">
                  {t("success")}
                </h3>
                <p className="text-sm text-sand-700 leading-relaxed mb-6">
                  {t("send_code_to_partner") || "请将以下验证码发送给伴侣："}
                </p>
                
                <button
                  onClick={() => copyToClipboard(generatedCode, 'code')}
                  className="w-full py-4 bg-sand-50 border-2 border-dashed border-tan-300 rounded-xl flex flex-col items-center justify-center gap-2 hover:bg-sand-100 transition-colors group cursor-pointer"
                >
                  <span className="font-mono text-3xl font-bold tracking-[0.25em] text-brown-900 ml-2">
                    {generatedCode}
                  </span>
                  <div className="flex items-center gap-1 text-xs text-sand-600 font-medium group-hover:text-brown-800">
                    {copiedCode ? <Check className="w-3 h-3 text-green-600" /> : <Copy className="w-3 h-3" />}
                    {copiedCode ? t("copied") : t("copy_code")}
                  </div>
                </button>

                <button
                  onClick={closePartnerModal}
                  className="mt-6 px-8 py-3 rounded-xl font-medium text-white bg-brown-800 hover:bg-brown-900 transition-colors shadow-sm w-full"
                >
                  {t("agree") || "OK"}
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </>
  );
}

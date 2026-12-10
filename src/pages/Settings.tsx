import { useState, useRef } from "react";
import { useAuth } from "../context/AuthContext";
import { useDialog } from "../context/DialogContext";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { Settings as SettingsIcon, Download, Upload, Lock, ShieldCheck, ArrowLeft, Key } from "lucide-react";
import { apiFetch } from "../lib/api";
import { getPasswordProblem } from "../lib/password";
import { getNativeDeviceMetadata } from "../lib/secure-storage";

export default function Settings() {
  const { appUser, token, login } = useAuth();
  const { showAlert, showConfirm } = useDialog();
  const { t } = useTranslation();
  const navigate = useNavigate();

  const [oldPassword, setOldPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordMsg, setPasswordMsg] = useState("");
  const [exporting, setExporting] = useState(false);
  const [importing, setImporting] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    if (newPassword !== confirmPassword) {
      setPasswordMsg(t("passwords_dont_match") || "Passwords do not match.");
      return;
    }
    const problem = getPasswordProblem(newPassword);
    if (problem) {
      setPasswordMsg(t(problem === "too_short" ? "password_too_short" : "password_too_long"));
      return;
    }
    try {
      const nativeDevice = await getNativeDeviceMetadata();
      const res = await apiFetch("/api/auth/password", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${token}`
        },
        body: JSON.stringify({ oldPassword, newPassword, ...nativeDevice })
      });
      const data = await res.json();
      if (res.ok) {
        if (data.token && appUser) {
          login(data.token, appUser, data.refreshToken);
        }
        setPasswordMsg(t("password_changed") || "Password changed successfully!");
        setOldPassword("");
        setNewPassword("");
        setConfirmPassword("");
      } else {
        setPasswordMsg(data.error || "Failed to change password.");
      }
    } catch (e: any) {
      setPasswordMsg(e.message || "Failed to change password.");
    }
  };

  const handleExport = async () => {
    if (!token) return;
    setExporting(true);
    await showAlert(t("export_started") || "Export started. Your browser will download the backup soon.");
    try {
      const res = await apiFetch("/api/users/export", {
        headers: { "Authorization": `Bearer ${token}` }
      });
      if (!res.ok) throw new Error("Failed to export.");
      
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `wish_backup_${new Date().getTime()}.zip`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      await showAlert("Export failed.", "Error");
    } finally {
      setExporting(false);
    }
  };

  const handleImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !token) return;
    setImporting(true);
    try {
      const formData = new FormData();
      formData.append('file', file);

      const res = await apiFetch("/api/users/import", {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${token}`
        },
        body: formData
      });
      if (!res.ok) {
        const errorData = await res.json();
        throw new Error(errorData.error || "Failed to import server data.");
      }
      await showAlert(t("import_success") || "Import successful!");
    } catch (e: any) {
      await showAlert(e.message || "Import failed.", "Error");
    } finally {
      setImporting(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const handleResetRecoveryKey = async () => {
    if (!token) return;
    const confirm = await showConfirm(
      t("reset_recovery_key_warning") || "Resetting will invalidate the old key immediately. Are you sure?",
      t("notice") || "Warning"
    );
    if (!confirm) return;

    try {
      const nativeDevice = await getNativeDeviceMetadata();
      const res = await apiFetch("/api/auth/recovery-key/generate", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${token}`
        },
        body: JSON.stringify(nativeDevice)
      });
      const data = await res.json();
      if (data.token && appUser) {
        login(data.token, appUser, data.refreshToken);
      }
      if (data.key) {
        // Since GlobalPopups is in MainLayout, we can just trigger it by forcing a check or just showing the key here.
        // Wait, if we generate it here, we should probably alert the user here because GlobalPopups only triggers when `hasKey === false`.
        // We'll use showAlert to display the new key. Or even better, just reload the page and let GlobalPopups handle it if we set it to NULL first?
        // No, we have the new key here, we can just show it.
        const keyMsg = `${t("new_recovery_key_is") || "Your new recovery key is:"}\n\n${data.key}\n\n${t("please_save_securely") || "Please save it securely."}`;
        await showAlert(keyMsg, t("new_recovery_key_title") || "New Recovery Key", data.key);
      }
    } catch (e: any) {
      await showAlert("Failed to generate recovery key.", "Error");
    }
  };

  return (
    <div className="space-y-6 pb-24">
      <header className="flex items-center gap-4 mb-4 px-2">
        <button onClick={() => navigate(-1)} className="p-2 text-sand-700 hover:text-brown-800 transition-colors bg-white rounded-full shadow-sm border border-sand-200">
          <ArrowLeft className="w-5 h-5" />
        </button>
        <h1 className="text-2xl font-serif font-bold text-brown-800 flex items-center gap-2">
          {t("nav_settings") || "Settings"}
          <SettingsIcon className="w-5 h-5" />
        </h1>
      </header>
      
      {appUser?.email && (
        <div className="bg-sand-100 rounded-2xl p-4 border border-sand-200 flex items-center gap-3">
          <ShieldCheck className="w-5 h-5 text-brown-800" />
          <div className="text-sm font-medium text-brown-900">
            {t("welcome") || "Welcome"}, <span className="font-bold">{appUser.email}</span>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="bg-white p-6 rounded-3xl border border-sand-200 shadow-sm space-y-4">
          <div className="flex items-center gap-2 mb-2 text-brown-800">
            <ShieldCheck className="w-5 h-5" />
            <h2 className="text-lg font-bold font-serif">{t("change_password") || "Change Password"}</h2>
          </div>
          <form onSubmit={handleChangePassword} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-sand-700 mb-1">{t("old_password") || "Old Password"}</label>
              <input
                type="password"
                required
                className="w-full px-4 py-3 bg-sand-50 border border-sand-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-brown-800"
                value={oldPassword}
                onChange={(e) => setOldPassword(e.target.value)}
              />
            </div>
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-sand-700 mb-1">{t("new_password") || "New Password"}</label>
              <input
                type="password"
                required
                minLength={8}
                maxLength={72}
                autoComplete="new-password"
                className="w-full px-4 py-3 bg-sand-50 border border-sand-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-brown-800"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
              />
            </div>
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-sand-700 mb-1">{t("confirm_password") || "Confirm Password"}</label>
              <input
                type="password"
                required
                minLength={8}
                maxLength={72}
                autoComplete="new-password"
                className="w-full px-4 py-3 bg-sand-50 border border-sand-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-brown-800"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
              />
            </div>
            {passwordMsg && <p className="text-sm font-medium text-sage-600">{passwordMsg}</p>}
            <button
              type="submit"
              disabled={!oldPassword || !newPassword || !confirmPassword}
              className="w-full py-3 bg-brown-800 hover:bg-brown-900 disabled:opacity-50 text-white rounded-xl font-medium transition-colors flex items-center justify-center gap-2 text-sm"
            >
              <Lock className="w-4 h-4" />
              {t("update_password") || "Update Password"}
            </button>
          </form>
        </div>

        <div className="space-y-6">
          <div className="bg-white p-6 rounded-3xl border border-sand-200 shadow-sm space-y-4 h-fit">
            <div className="flex items-center gap-2 mb-2 text-brown-800">
              <Download className="w-5 h-5" />
              <h2 className="text-lg font-bold font-serif">{t("data_management") || "Data Management"}</h2>
            </div>
            
            <p className="text-sm text-sand-700 leading-relaxed mb-4">
              {t("data_desc") || "Export all your wishes, memories, and photos/videos to a backup file. You can restore them later using the import tool."}
            </p>

            <div className="space-y-3">
              <button
                type="button"
                onClick={handleExport}
                disabled={exporting}
                className="w-full py-3 bg-tan-500 hover:bg-tan-600 disabled:opacity-50 text-white rounded-xl font-medium transition-colors flex items-center justify-center gap-2 text-sm"
              >
                <Download className="w-4 h-4" />
                {exporting ? (t("exporting") || "Exporting...") : (t("export_data") || "Export Data")}
              </button>
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                disabled={importing}
                className="w-full py-3 bg-sand-100 hover:bg-sand-200 disabled:opacity-50 text-brown-800 border border-sand-200 rounded-xl font-medium transition-colors flex items-center justify-center gap-2 text-sm"
              >
                <Upload className="w-4 h-4" />
                {importing ? (t("importing") || "Importing...") : (t("import_data") || "Import Data")}
              </button>
              <input type="file" accept=".zip" className="hidden" ref={fileRef} onChange={handleImport} />
            </div>
          </div>

          <div className="bg-white p-6 rounded-3xl border border-sand-200 shadow-sm space-y-4 h-fit">
            <div className="flex items-center gap-2 mb-2 text-brown-800">
              <Key className="w-5 h-5" />
              <h2 className="text-lg font-bold font-serif">{t("recovery_key") || "Recovery Key"}</h2>
            </div>
            
            <p className="text-sm text-sand-700 leading-relaxed mb-4">
              {t("new_recovery_key_desc") || "Save this key to recover your account if both you and your partner forget your passwords."}
            </p>

            <button
              type="button"
              onClick={handleResetRecoveryKey}
              className="w-full py-3 bg-red-50 hover:bg-red-100 text-red-600 border border-red-200 rounded-xl font-medium transition-colors flex items-center justify-center gap-2 text-sm"
            >
              <Key className="w-4 h-4" />
              {t("reset_recovery_key") || "Reset Recovery Key"}
            </button>
          </div>
        </div>
      </div>

      <footer className="pt-2 text-center text-xs text-sand-700">
        <span>Made by </span>
        <a
          href="https://git2lains.github.io/personal-site"
          target="_blank"
          rel="noopener noreferrer"
          className="font-medium text-brown-800 hover:text-tan-600 underline decoration-sand-300 underline-offset-4 transition-colors"
        >
          lains
        </a>
      </footer>
    </div>
  );
}

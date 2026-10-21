import React, { createContext, useContext, useState, ReactNode } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { AlertCircle, Info, Copy, Check } from 'lucide-react';
import { useTranslation } from 'react-i18next';

type DialogType = 'alert' | 'confirm';

interface DialogOptions {
  type: DialogType;
  title?: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  copyText?: string;
  onConfirm?: () => void;
  onCancel?: () => void;
}

interface DialogContextType {
  showAlert: (message: string, title?: string, copyText?: string) => Promise<void>;
  showConfirm: (message: string, title?: string, confirmLabel?: string, cancelLabel?: string) => Promise<boolean>;
}

const DialogContext = createContext<DialogContextType | undefined>(undefined);

export function DialogProvider({ children }: { children: ReactNode }) {
  const [dialog, setDialog] = useState<DialogOptions | null>(null);
  const [copied, setCopied] = useState(false);
  const { t } = useTranslation();

  const showAlert = (message: string, title?: string, copyText?: string) => {
    return new Promise<void>((resolve) => {
      setDialog({
        type: 'alert',
        title: title || t("notice") || "Notice",
        message,
        confirmLabel: t("agree") || "OK",
        copyText,
        onConfirm: () => {
          setCopied(false);
          setDialog(null);
          resolve();
        }
      });
    });
  };

  const showConfirm = (message: string, title?: string, confirmLabel?: string, cancelLabel?: string) => {
    return new Promise<boolean>((resolve) => {
      setDialog({
        type: 'confirm',
        title: title || t("notice") || "Confirm",
        message,
        confirmLabel: confirmLabel || t("agree") || "Yes",
        cancelLabel: cancelLabel || t("cancel") || "Cancel",

        onConfirm: () => {
          setCopied(false);
          setDialog(null);
          resolve(true);
        },
        onCancel: () => {
          setCopied(false);
          setDialog(null);
          resolve(false);
        }
      });
    });
  };

  return (
    <DialogContext.Provider value={{ showAlert, showConfirm }}>
      {children}
      <AnimatePresence>
        {dialog && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-brown-900/40 backdrop-blur-sm">
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 10 }}
              className="bg-white rounded-3xl p-6 w-full max-w-sm shadow-xl border border-sand-200 relative overflow-hidden"
            >
              <div className="flex items-start gap-4">
                <div className="shrink-0 p-3 bg-sand-100 rounded-full text-brown-800">
                  {dialog.type === 'confirm' ? <AlertCircle className="w-6 h-6" /> : <Info className="w-6 h-6" />}
                </div>
                <div>
                  <h3 className="text-lg font-bold text-brown-900 leading-tight">
                    {dialog.title}
                  </h3>
                  <p className="mt-2 text-sm text-sand-700 leading-relaxed whitespace-pre-wrap">
                    {dialog.message}
                  </p>
                </div>
              </div>
              <div className="mt-6 flex justify-end gap-3 hover:opacity-100">
                {dialog.copyText && (
                  <button
                    onClick={() => {
                      const text = dialog.copyText!;
                      if (navigator.clipboard && window.isSecureContext) {
                        navigator.clipboard.writeText(text);
                      } else {
                        const textArea = document.createElement("textarea");
                        textArea.value = text;
                        textArea.style.position = "absolute";
                        textArea.style.left = "-999999px";
                        document.body.prepend(textArea);
                        textArea.select();
                        try {
                          document.execCommand('copy');
                        } catch (error) {
                          console.error('Fallback copy failed', error);
                        } finally {
                          textArea.remove();
                        }
                      }
                      setCopied(true);
                      setTimeout(() => setCopied(false), 2000);
                    }}
                    className="mr-auto px-5 py-2.5 rounded-xl font-medium text-sm text-brown-700 bg-sand-100 hover:bg-sand-200 transition-colors flex items-center gap-2"
                  >
                    {copied ? <Check className="w-4 h-4 text-green-600" /> : <Copy className="w-4 h-4" />}
                    {copied ? (t("copied") || "Copied!") : (t("copy") || "Copy")}
                  </button>
                )}
                {dialog.type === 'confirm' && (
                  <button
                    onClick={dialog.onCancel}
                    className="px-5 py-2.5 rounded-xl font-medium text-sm text-brown-700 bg-sand-100 hover:bg-sand-200 transition-colors"
                  >
                    {dialog.cancelLabel}
                  </button>
                )}
                <button
                  onClick={dialog.onConfirm}
                  className="px-5 py-2.5 rounded-xl font-medium text-sm text-white bg-brown-800 hover:bg-brown-900 transition-colors shadow-sm"
                >
                  {dialog.confirmLabel}
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </DialogContext.Provider>
  );
}

export function useDialog() {
  const context = useContext(DialogContext);
  if (!context) throw new Error("useDialog must be used within a DialogProvider");
  return context;
}

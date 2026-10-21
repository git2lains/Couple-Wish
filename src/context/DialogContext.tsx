import React, { createContext, useContext, useState, ReactNode } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { AlertCircle, Info } from 'lucide-react';

type DialogType = 'alert' | 'confirm';

interface DialogOptions {
  type: DialogType;
  title?: string;
  message: string | ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  onConfirm?: () => void;
  onCancel?: () => void;
}

interface DialogContextType {
  showAlert: (message: string | ReactNode, title?: string) => Promise<void>;
  showConfirm: (message: string | ReactNode, title?: string, confirmLabel?: string, cancelLabel?: string) => Promise<boolean>;
}

const DialogContext = createContext<DialogContextType | undefined>(undefined);

export function DialogProvider({ children }: { children: ReactNode }) {
  const [dialog, setDialog] = useState<DialogOptions | null>(null);

  const showAlert = (message: string | ReactNode, title = "Notice") => {
    return new Promise<void>((resolve) => {
      setDialog({
        type: 'alert',
        title,
        message,
        confirmLabel: "OK",
        onConfirm: () => {
          setDialog(null);
          resolve();
        }
      });
    });
  };

  const showConfirm = (message: string | ReactNode, title = "Confirm", confirmLabel = "Yes", cancelLabel = "Cancel") => {
    return new Promise<boolean>((resolve) => {
      setDialog({
        type: 'confirm',
        title,
        message,
        confirmLabel,
        cancelLabel,
        onConfirm: () => {
          setDialog(null);
          resolve(true);
        },
        onCancel: () => {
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
                  <div className="mt-2 text-sm text-sand-700 leading-relaxed whitespace-pre-wrap w-full">
                    {dialog.message}
                  </div>
                </div>
              </div>
              <div className="mt-6 flex justify-end gap-3 hover:opacity-100">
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

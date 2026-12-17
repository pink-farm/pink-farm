"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Pencil, Plus, X } from "lucide-react";

export function OrderIdCell({
  orderId,
  initialAdminOrderId,
  onUpdated,
  compact = false,
}: {
  orderId: string;
  initialAdminOrderId?: string | null;
  onUpdated?: (newAdminOrderId: string) => void;
  compact?: boolean;
}) {
  const router = useRouter();
  const [localSavedId, setLocalSavedId] = useState<string | null>(null);
  const savedId = localSavedId ?? (initialAdminOrderId?.trim() || "");
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(savedId);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const startEditing = () => {
    setDraft(savedId);
    setError(null);
    setEditing(true);
  };

  const cancelEditing = () => {
    setDraft(savedId);
    setError(null);
    setEditing(false);
  };

  const handleSave = async () => {
    const trimmed = draft.trim();
    if (!trimmed) {
      setError("Please enter an Order ID.");
      return;
    }

    setSaving(true);
    setError(null);

    try {
      const response = await fetch(`/api/admin/orders/${encodeURIComponent(orderId)}/order-id`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ adminOrderId: trimmed }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        setError(typeof data.error === "string" ? data.error : "Could not save Order ID.");
        return;
      }

      const updatedValue = typeof data.order?.adminOrderId === "string" ? data.order.adminOrderId.trim() : trimmed;
      setLocalSavedId(updatedValue);
      setEditing(false);
      onUpdated?.(updatedValue);
      router.refresh();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  if (editing) {
    return (
      <div className="min-w-[190px] space-y-1.5">
        <div className="flex items-center gap-1.5">
          <input
            type="text"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void handleSave();
              } else if (e.key === "Escape") {
                e.preventDefault();
                cancelEditing();
              }
            }}
            placeholder="Paste Order ID"
            aria-label="Order ID"
            autoFocus
            disabled={saving}
            className="w-full min-w-0 rounded-lg border border-brand-green/40 bg-white px-2.5 py-1.5 font-mono text-xs font-semibold text-gray-900 outline-none focus:border-brand-green focus:ring-2 focus:ring-emerald-100 disabled:opacity-60"
          />
          <button
            type="button"
            onClick={() => void handleSave()}
            disabled={saving}
            className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-brand-green px-2.5 py-1.5 text-xs font-bold text-white transition hover:bg-brand-green/90 disabled:opacity-60 cursor-pointer"
            title="Save Order ID"
          >
            <Check size={12} />
            <span>{saving ? "..." : "Save"}</span>
          </button>
          <button
            type="button"
            onClick={cancelEditing}
            disabled={saving}
            aria-label="Cancel"
            className="inline-flex shrink-0 items-center justify-center rounded-lg border border-gray-200 bg-white p-1.5 text-gray-500 transition hover:bg-gray-100 hover:text-gray-800 disabled:opacity-60 cursor-pointer"
            title="Cancel"
          >
            <X size={13} />
          </button>
        </div>
        {error && <p className="text-[11px] font-medium text-red-600">{error}</p>}
      </div>
    );
  }

  if (savedId) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <span className={`font-mono font-bold text-brand-green break-all ${compact ? "text-xs" : "text-sm"}`}>
          {savedId}
        </span>
        <button
          type="button"
          onClick={startEditing}
          className="inline-flex items-center gap-1 rounded-lg border border-gray-200 bg-white px-2 py-1 text-[11px] font-semibold text-gray-600 transition hover:border-brand-green/40 hover:text-brand-green cursor-pointer"
          title="Edit Order ID"
        >
          <Pencil size={11} />
          <span>Edit</span>
        </button>
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={startEditing}
      className={`inline-flex items-center gap-1.5 rounded-xl border border-dashed border-brand-green/50 bg-emerald-50/60 font-bold text-brand-green transition hover:border-brand-green hover:bg-emerald-100/70 cursor-pointer ${
        compact ? "px-2.5 py-1 text-xs" : "px-3 py-1.5 text-xs"
      }`}
      title="Input Order ID"
    >
      <Plus size={13} />
      <span>Input Order ID</span>
    </button>
  );
}

"use client";

import { useState } from "react";
import { Copy, Check, Video, Eye } from "lucide-react";

export default function HomePage() {
  const [roomId, setRoomId] = useState("live-studio-1");
  const [copiedType, setCopiedType] = useState<"host" | "watch" | null>(null);

  const origin = typeof window !== "undefined" ? window.location.origin : "";
  const hostUrl = `${origin}/host/${encodeURIComponent(roomId.trim() || "live-studio-1")}`;
  const watchUrl = `${origin}/watch/${encodeURIComponent(roomId.trim() || "live-studio-1")}`;

  const copyLink = (url: string, type: "host" | "watch") => {
    navigator.clipboard.writeText(url);
    setCopiedType(type);
    setTimeout(() => setCopiedType(null), 1500);
  };

  return (
    <main className="min-h-dvh bg-black text-zinc-100 flex items-center justify-center p-4">
      <div className="w-full max-w-lg rounded-2xl border border-zinc-800 bg-zinc-950 p-6 space-y-6">
        <div className="space-y-1 text-center">
          <h1 className="text-2xl font-semibold">Self-Hosted Live Studio</h1>
          <p className="text-sm text-zinc-400">
            কোনো API বা সাবস্ক্রিপশন ছাড়াই ল্যাপটপ বা মোবাইল থেকে লাইভ করুন।
          </p>
        </div>

        <div className="space-y-2">
          <label className="text-xs text-zinc-400">Room Name / ID</label>
          <input
            value={roomId}
            onChange={(e) => setRoomId(e.target.value)}
            className="w-full rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-sm focus:outline-none focus:border-zinc-600"
          />
        </div>

        <div className="space-y-3">
          <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-3 space-y-2">
            <div className="flex items-center gap-2 text-xs font-medium text-emerald-400">
              <Video className="w-4 h-4" /> Host / Publisher Link (শুধু আপনার ডিভাইসের জন্য)
            </div>
            <div className="flex gap-2">
              <input readOnly value={hostUrl} className="flex-1 bg-black/50 border border-zinc-800 rounded px-2 py-1.5 text-xs text-zinc-300" />
              <button onClick={() => copyLink(hostUrl, "host")} className="px-3 py-1.5 rounded bg-white text-black text-xs font-medium flex items-center gap-1">
                {copiedType === "host" ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />} Copy
              </button>
            </div>
          </div>

          <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-3 space-y-2">
            <div className="flex items-center gap-2 text-xs font-medium text-sky-400">
              <Eye className="w-4 h-4" /> Viewer Link (দর্শকদের শেয়ার করার জন্য)
            </div>
            <div className="flex gap-2">
              <input readOnly value={watchUrl} className="flex-1 bg-black/50 border border-zinc-800 rounded px-2 py-1.5 text-xs text-zinc-300" />
              <button onClick={() => copyLink(watchUrl, "watch")} className="px-3 py-1.5 rounded bg-zinc-800 text-white text-xs font-medium flex items-center gap-1">
                {copiedType === "watch" ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />} Copy
              </button>
            </div>
          </div>
        </div>
      </div>
    </main>
  );
}
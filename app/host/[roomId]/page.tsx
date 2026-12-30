"use client";

import React, { Suspense, useEffect, useRef, useState } from "react";
import { useParams } from "next/navigation";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { Camera, CameraOff, Upload, Square, Users, MessageSquare, Send, Radio } from "lucide-react";
import { getRtcConfig, getSupabaseBrowserClient } from "@/lib/realtime";

interface CommentItem {
  id: string;
  name: string;
  text: string;
  time: string;
}

type SourceMode = "off" | "camera" | "video";

function HostRoomContent() {
  const params = useParams<{ roomId: string }>();
  const rawRoomId = params?.roomId;
  const roomId = decodeURIComponent(
    Array.isArray(rawRoomId) ? rawRoomId[0] || "live-studio-1" : rawRoomId || "live-studio-1"
  );

  const clientIdRef = useRef<string>("");
  const channelRef = useRef<RealtimeChannel | null>(null);
  const peerConnectionsRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const localStreamRef = useRef<MediaStream | null>(null);
  const camStreamRef = useRef<MediaStream | null>(null);
  const previewVideoRef = useRef<HTMLVideoElement | null>(null);
  const fileVideoRef = useRef<HTMLVideoElement | null>(null);
  const fileUrlRef = useRef<string | null>(null);

  const [mode, setMode] = useState<SourceMode>("off");
  const [viewerCount, setViewerCount] = useState(0);
  const [status, setStatus] = useState("Connecting...");
  const [error, setError] = useState<string | null>(null);
  const [comments, setComments] = useState<CommentItem[]>([]);
  const [commentInput, setCommentInput] = useState("");

  const createPeerForViewer = async (viewerId: string, stream: MediaStream) => {
    const channel = channelRef.current;
    if (!channel) return;

    peerConnectionsRef.current.get(viewerId)?.close();
    const pc = new RTCPeerConnection(getRtcConfig());
    peerConnectionsRef.current.set(viewerId, pc);

    stream.getTracks().forEach((track) => pc.addTrack(track, stream));

    pc.onicecandidate = (event) => {
      if (event.candidate) {
        channel.send({
          type: "broadcast",
          event: "webrtc-ice",
          payload: {
            from: clientIdRef.current,
            to: viewerId,
            candidate: event.candidate.toJSON(),
          },
        });
      }
    };

    pc.oniceconnectionstatechange = () => {
      if (pc.iceConnectionState === "failed") {
        setError("WebRTC ICE failed for a viewer. Check TURN server reachability.");
      }
    };

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);

    await channel.send({
      type: "broadcast",
      event: "webrtc-offer",
      payload: { from: clientIdRef.current, to: viewerId, offer },
    });
  };

  const pushStreamToAllViewers = async (stream: MediaStream | null) => {
    localStreamRef.current = stream;
    if (!stream) {
      peerConnectionsRef.current.forEach((pc) => pc.close());
      peerConnectionsRef.current.clear();
      return;
    }
    for (const viewerId of Array.from(peerConnectionsRef.current.keys())) {
      await createPeerForViewer(viewerId, stream);
    }
  };

  const stopAllSources = async () => {
    camStreamRef.current?.getTracks().forEach((t) => t.stop());
    camStreamRef.current = null;

    if (fileVideoRef.current) {
      fileVideoRef.current.pause();
      fileVideoRef.current.removeAttribute("src");
      fileVideoRef.current.load();
    }
    if (fileUrlRef.current) {
      URL.revokeObjectURL(fileUrlRef.current);
      fileUrlRef.current = null;
    }
    if (previewVideoRef.current) {
      previewVideoRef.current.srcObject = null;
    }
    setMode("off");
    await pushStreamToAllViewers(null);
  };

  const startCamera = async () => {
    setError(null);
    try {
      await stopAllSources();
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "environment" },
        audio: true,
      });
      camStreamRef.current = stream;
      if (previewVideoRef.current) {
        previewVideoRef.current.srcObject = stream;
        await previewVideoRef.current.play().catch(() => {});
      }
      setMode("camera");
      await pushStreamToAllViewers(stream);
    } catch {
      setError("Camera or mic failed. Check HTTPS and browser permissions.");
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    const fileVideo = fileVideoRef.current;
    if (!file || !fileVideo) return;

    setError(null);
    try {
      await stopAllSources();
      const url = URL.createObjectURL(file);
      fileUrlRef.current = url;
      fileVideo.src = url;
      fileVideo.muted = false;
      await fileVideo.play();

      const stream = (fileVideo as HTMLVideoElement & { captureStream?: () => MediaStream }).captureStream?.();
      if (!stream) {
        setError("captureStream is not supported on this browser.");
        return;
      }
      if (previewVideoRef.current) {
        previewVideoRef.current.srcObject = stream;
        await previewVideoRef.current.play().catch(() => {});
      }
      setMode("video");
      await pushStreamToAllViewers(stream);
    } catch {
      setError("Could not stream this video file.");
    }
  };

  useEffect(() => {
    clientIdRef.current = `host-${crypto.randomUUID().slice(0, 8)}`;
    const supabase = getSupabaseBrowserClient();
    const channel = supabase.channel(`room:${roomId}`, {
      config: { presence: { key: clientIdRef.current } },
    });
    channelRef.current = channel;

    const recomputeViewers = () => {
      const state = channel.presenceState<{ role?: string }>();
      let count = 0;
      Object.values(state).forEach((entries) => {
        entries.forEach((entry) => {
          if (entry.role === "viewer") count += 1;
        });
      });
      setViewerCount(count);
    };

    channel
      .on("presence", { event: "sync" }, recomputeViewers)
      .on("broadcast", { event: "chat" }, ({ payload }) => {
        setComments((prev) => [...prev, payload as CommentItem]);
      })
      .on("broadcast", { event: "viewer-ready" }, async ({ payload }) => {
        const viewerId = (payload as { viewerId?: string })?.viewerId;
        if (!viewerId) return;
        if (!peerConnectionsRef.current.has(viewerId)) {
          peerConnectionsRef.current.set(viewerId, new RTCPeerConnection(getRtcConfig()));
        }
        if (localStreamRef.current) {
          await createPeerForViewer(viewerId, localStreamRef.current);
        }
      })
      .on("broadcast", { event: "webrtc-answer" }, async ({ payload }) => {
        const { from, to, answer } = payload as {
          from: string;
          to: string;
          answer: RTCSessionDescriptionInit;
        };
        if (to !== clientIdRef.current) return;
        const pc = peerConnectionsRef.current.get(from);
        if (pc) await pc.setRemoteDescription(new RTCSessionDescription(answer));
      })
      .on("broadcast", { event: "webrtc-ice" }, async ({ payload }) => {
        const { from, to, candidate } = payload as {
          from: string;
          to: string;
          candidate: RTCIceCandidateInit;
        };
        if (to !== clientIdRef.current || !candidate) return;
        const pc = peerConnectionsRef.current.get(from);
        if (pc) await pc.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => {});
      })
      .subscribe(async (subStatus) => {
        if (subStatus === "SUBSCRIBED") {
          setStatus("Host Live (Supabase)");
          await channel.track({ role: "host", name: "Host" });
        }
      });

    return () => {
      void stopAllSources();
      void supabase.removeChannel(channel);
      channelRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomId]);

  const sendComment = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = commentInput.trim();
    if (!text || !channelRef.current) return;
    const item: CommentItem = {
      id: crypto.randomUUID(),
      name: "Host",
      text,
      time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
    };
    setComments((prev) => [...prev, item]);
    await channelRef.current.send({ type: "broadcast", event: "chat", payload: item });
    setCommentInput("");
  };

  return (
    <div className="min-h-dvh bg-black text-zinc-100 flex flex-col">
      <header className="h-14 border-b border-zinc-800 px-4 flex items-center justify-between bg-zinc-950">
        <div className="flex items-center gap-2.5">
          <Radio className="w-4 h-4 text-emerald-400" />
          <span className="font-semibold text-sm">Host Studio — {roomId}</span>
          <span className="text-xs text-zinc-400">({status})</span>
        </div>
        <div className="flex items-center gap-1.5 text-xs bg-zinc-900 border border-zinc-800 px-3 py-1 rounded-full">
          <Users className="w-3.5 h-3.5 text-sky-400" />
          <span>{viewerCount} watching</span>
        </div>
      </header>

      <div className="flex-1 grid grid-cols-1 lg:grid-cols-3 gap-4 p-4">
        <main className="lg:col-span-2 flex flex-col gap-4">
          {error && (
            <div className="rounded-lg border border-red-800 bg-red-950/60 px-4 py-2.5 text-sm text-red-200">
              {error}
            </div>
          )}
          <div className="relative flex-1 min-h-[280px] rounded-2xl border border-zinc-800 bg-zinc-950 overflow-hidden flex items-center justify-center">
            <video ref={previewVideoRef} autoPlay playsInline muted className="w-full h-full object-contain bg-black" />
            {mode === "off" && (
              <p className="absolute text-sm text-zinc-500">Start camera or select a video file</p>
            )}
          </div>
          <video ref={fileVideoRef} playsInline controls className="hidden" />
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" onClick={startCamera} className="px-4 py-2.5 rounded-xl bg-white text-black text-sm font-medium flex items-center gap-2">
              {mode === "camera" ? <Camera className="w-4 h-4" /> : <CameraOff className="w-4 h-4" />}
              Camera Live
            </button>
            <label className="cursor-pointer px-4 py-2.5 rounded-xl bg-zinc-800 text-white text-sm font-medium flex items-center gap-2">
              <Upload className="w-4 h-4" />
              Play Video File
              <input type="file" accept="video/*" onChange={handleFileUpload} className="hidden" />
            </label>
            <button type="button" onClick={() => void stopAllSources()} className="px-4 py-2.5 rounded-xl bg-red-600 text-white text-sm font-medium flex items-center gap-2">
              <Square className="w-4 h-4" />
              Stop ({mode})
            </button>
          </div>
        </main>

        <aside className="rounded-2xl border border-zinc-800 bg-zinc-950 flex flex-col h-[460px] lg:h-auto">
          <div className="px-4 py-3 border-b border-zinc-800 flex items-center gap-2 text-xs font-medium">
            <MessageSquare className="w-4 h-4 text-zinc-400" />
            Live Comments
          </div>
          <div className="flex-1 overflow-y-auto p-4 space-y-3">
            {comments.map((c) => (
              <div key={c.id} className="space-y-0.5">
                <div className="flex items-baseline justify-between">
                  <span className="text-xs font-medium text-zinc-200">{c.name}</span>
                  <span className="text-[10px] text-zinc-500">{c.time}</span>
                </div>
                <p className="text-sm text-zinc-300 break-words">{c.text}</p>
              </div>
            ))}
          </div>
          <form onSubmit={(e) => void sendComment(e)} className="p-3 border-t border-zinc-800 flex gap-2">
            <input
              value={commentInput}
              onChange={(e) => setCommentInput(e.target.value)}
              placeholder="Comment as Host..."
              className="flex-1 rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-sm"
            />
            <button type="submit" className="p-2 rounded-lg bg-white text-black" aria-label="Send comment">
              <Send className="w-4 h-4" />
            </button>
          </form>
        </aside>
      </div>
    </div>
  );
}

export default function HostRoomPage() {
  return (
    <Suspense fallback={<div className="min-h-dvh bg-black text-zinc-400 flex items-center justify-center">Loading Host Studio...</div>}>
      <HostRoomContent />
    </Suspense>
  );
}
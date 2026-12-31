"use client";

import React, { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useParams } from "next/navigation";
import type { RealtimeChannel } from "@supabase/supabase-js";
import {
  Camera,
  CameraOff,
  Upload,
  Square,
  Users,
  MessageSquare,
  Send,
  Radio,
  Copy,
  Check,
  X,
} from "lucide-react";
import { getRtcConfig, getSupabaseBrowserClient } from "@/lib/realtime";

interface CommentItem {
  id: string;
  name: string;
  text: string;
  time: string;
}

type SourceMode = "off" | "camera" | "video";

function getTimeNow() {
  return new Date().toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });
}

function HostRoomContent() {
  const params = useParams<{ roomId: string }>();
  const rawRoomId = params?.roomId;
  const roomId = decodeURIComponent(
    Array.isArray(rawRoomId)
      ? rawRoomId[0] || "live-studio-1"
      : rawRoomId || "live-studio-1"
  );

  const clientIdRef = useRef<string>("");
  const channelRef = useRef<RealtimeChannel | null>(null);
  const peerConnectionsRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const pendingIceRef = useRef<Map<string, RTCIceCandidateInit[]>>(new Map());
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
  const [copied, setCopied] = useState(false);

  const flushPendingIce = useCallback(
    async (viewerId: string, pc: RTCPeerConnection) => {
      const queue = pendingIceRef.current.get(viewerId);
      if (!queue || queue.length === 0) return;
      pendingIceRef.current.set(viewerId, []);
      for (const candidate of queue) {
        await pc.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => {});
      }
    },
    []
  );

  const createPeerForViewer = useCallback(
    async (viewerId: string, stream: MediaStream) => {
      const channel = channelRef.current;
      if (!channel) return;

      const existing = peerConnectionsRef.current.get(viewerId);
      if (existing) {
        existing.close();
        peerConnectionsRef.current.delete(viewerId);
      }
      pendingIceRef.current.set(viewerId, []);

      const pc = new RTCPeerConnection(getRtcConfig());
      peerConnectionsRef.current.set(viewerId, pc);

      stream.getTracks().forEach((track) => {
        pc.addTrack(track, stream);
      });

      pc.onicecandidate = (event) => {
        if (event.candidate) {
          void channel.send({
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
          setError(
            "WebRTC ICE failed for a viewer. Configure a TURN server if testing across networks."
          );
        }
      };

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);

      await channel.send({
        type: "broadcast",
        event: "webrtc-offer",
        payload: { from: clientIdRef.current, to: viewerId, offer },
      });
    },
    []
  );

  const pushStreamToAllViewers = useCallback(
    async (stream: MediaStream | null, nextMode: SourceMode) => {
      localStreamRef.current = stream;

      if (!stream) {
        peerConnectionsRef.current.forEach((pc) => pc.close());
        peerConnectionsRef.current.clear();
        pendingIceRef.current.clear();
        await channelRef.current?.send({
          type: "broadcast",
          event: "host-stopped",
          payload: { from: clientIdRef.current },
        });
        return;
      }

      const viewerIds = new Set<string>(peerConnectionsRef.current.keys());
      const state = channelRef.current?.presenceState<{
        role?: string;
        clientId?: string;
      }>();
      if (state) {
        Object.entries(state).forEach(([key, entries]) => {
          entries.forEach((entry) => {
            if (entry.role === "viewer") {
              viewerIds.add(entry.clientId || key);
            }
          });
        });
      }

      await channelRef.current?.send({
        type: "broadcast",
        event: "stream-live",
        payload: { from: clientIdRef.current, mode: nextMode },
      });

      for (const viewerId of viewerIds) {
        await createPeerForViewer(viewerId, stream);
      }
    },
    [createPeerForViewer]
  );

  const stopAllSources = useCallback(async () => {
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
    await pushStreamToAllViewers(null, "off");
  }, [pushStreamToAllViewers]);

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
      await pushStreamToAllViewers(stream, "camera");
    } catch {
      setError("Camera or mic permission denied (check HTTPS and permissions).");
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

      const captureEl = fileVideo as HTMLVideoElement & {
        captureStream?: () => MediaStream;
      };
      const stream = captureEl.captureStream?.();
      if (!stream || stream.getVideoTracks().length === 0) {
        setError("captureStream is not supported or has no video tracks on this browser.");
        return;
      }

      if (previewVideoRef.current) {
        previewVideoRef.current.srcObject = stream;
        await previewVideoRef.current.play().catch(() => {});
      }

      setMode("video");
      await pushStreamToAllViewers(stream, "video");
    } catch {
      setError("Could not stream this video file.");
    }
  };

  useEffect(() => {
    clientIdRef.current = `host-${crypto.randomUUID().slice(0, 8)}`;
    let supabase;
    try {
      supabase = getSupabaseBrowserClient();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Supabase config missing.");
      setStatus("Config Error");
      return;
    }

    const channel = supabase.channel(`room:${roomId}`, {
      config: {
        presence: { key: clientIdRef.current },
        broadcast: { self: false },
      },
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
        if (payload && typeof payload === "object") {
          setComments((prev) => [...prev, payload as CommentItem]);
        }
      })
      .on("broadcast", { event: "viewer-ready" }, async ({ payload }) => {
        const viewerId = (payload as { viewerId?: string })?.viewerId;
        if (!viewerId) return;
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
        if (!pc) return;
        await pc
          .setRemoteDescription(new RTCSessionDescription(answer))
          .catch(() => {});
        await flushPendingIce(from, pc);
      })
      .on("broadcast", { event: "webrtc-ice" }, async ({ payload }) => {
        const { from, to, candidate } = payload as {
          from: string;
          to: string;
          candidate: RTCIceCandidateInit;
        };
        if (to !== clientIdRef.current || !candidate) return;
        const pc = peerConnectionsRef.current.get(from);
        if (!pc || !pc.remoteDescription) {
          const queue = pendingIceRef.current.get(from) ?? [];
          queue.push(candidate);
          pendingIceRef.current.set(from, queue);
          return;
        }
        await pc.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => {});
      })
      .subscribe(async (subStatus, err) => {
        if (subStatus === "SUBSCRIBED") {
          setStatus("Host Live (Supabase)");
          await channel.track({
            role: "host",
            clientId: clientIdRef.current,
            name: "Host",
          });
          if (localStreamRef.current) {
            await pushStreamToAllViewers(localStreamRef.current, mode);
          }
        } else if (subStatus === "CHANNEL_ERROR" || subStatus === "TIMED_OUT") {
          setStatus(`Realtime ${subStatus}`);
          if (err) setError(err.message);
        }
      });

    return () => {
      void stopAllSources();
      void supabase.removeChannel(channel);
      channelRef.current = null;
    };
  }, [roomId, createPeerForViewer, flushPendingIce, pushStreamToAllViewers, stopAllSources, mode]);

  const copyWatchLink = () => {
    const url = `${window.location.origin}/watch/${encodeURIComponent(roomId)}`;
    navigator.clipboard?.writeText(url).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const sendComment = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = commentInput.trim();
    if (!text || !channelRef.current) return;
    const item: CommentItem = {
      id: crypto.randomUUID(),
      name: "Host",
      text,
      time: getTimeNow(),
    };
    setComments((prev) => [...prev, item]);
    await channelRef.current.send({
      type: "broadcast",
      event: "chat",
      payload: item,
    });
    setCommentInput("");
  };

  return (
    <div className="min-h-dvh bg-black text-zinc-100 flex flex-col">
      <header className="min-h-14 border-b border-zinc-800 px-3 sm:px-4 py-2 flex flex-wrap items-center justify-between gap-2 bg-zinc-950">
        <div className="flex items-center gap-2 min-w-0">
          <Radio className="w-4 h-4 text-emerald-400 shrink-0" />
          <span className="font-semibold text-sm truncate">Host — {roomId}</span>
          <span className="text-xs text-zinc-400 hidden sm:inline">
            ({status})
          </span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={copyWatchLink}
            className="flex items-center gap-1.5 text-xs bg-zinc-900 border border-zinc-800 px-2.5 py-1.5 rounded-full hover:bg-zinc-800 transition"
          >
            {copied ? (
              <Check className="w-3.5 h-3.5 text-emerald-400" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
            <span>{copied ? "Copied" : "Watch Link"}</span>
          </button>
          <div className="flex items-center gap-1.5 text-xs bg-zinc-900 border border-zinc-800 px-3 py-1.5 rounded-full">
            <Users className="w-3.5 h-3.5 text-sky-400" />
            <span>{viewerCount}</span>
          </div>
        </div>
      </header>

      <div className="flex-1 grid grid-cols-1 lg:grid-cols-3 gap-4 p-3 sm:p-4">
        <main className="lg:col-span-2 flex flex-col gap-3 sm:gap-4 min-w-0">
          {error && (
            <div className="flex items-center justify-between gap-2 rounded-lg border border-red-800 bg-red-950/60 px-4 py-2.5 text-xs sm:text-sm text-red-200">
              <span>{error}</span>
              <button
                type="button"
                onClick={() => setError(null)}
                aria-label="Dismiss error"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          <div className="relative flex-1 min-h-[240px] sm:min-h-[340px] rounded-2xl border border-zinc-800 bg-zinc-950 overflow-hidden flex items-center justify-center">
            <video
              ref={previewVideoRef}
              autoPlay
              playsInline
              muted
              className="w-full h-full object-contain bg-black"
            />
            {mode === "off" && (
              <p className="absolute text-sm text-zinc-500 px-4 text-center">
                Start Camera Live or select a local Video File
              </p>
            )}
          </div>

          <video ref={fileVideoRef} playsInline controls className="hidden" />

          <div className="flex flex-wrap items-center gap-2 sm:gap-3">
            <button
              type="button"
              onClick={startCamera}
              className="px-4 py-2.5 rounded-xl bg-white text-black text-sm font-medium flex items-center gap-2 hover:bg-zinc-200 transition"
            >
              {mode === "camera" ? (
                <Camera className="w-4 h-4" />
              ) : (
                <CameraOff className="w-4 h-4" />
              )}
              Camera Live
            </button>

            <label className="cursor-pointer px-4 py-2.5 rounded-xl bg-zinc-800 text-white text-sm font-medium flex items-center gap-2 hover:bg-zinc-700 transition">
              <Upload className="w-4 h-4" />
              Play Video File
              <input
                type="file"
                accept="video/*"
                onChange={handleFileUpload}
                className="hidden"
              />
            </label>

            <button
              type="button"
              onClick={() => void stopAllSources()}
              className="px-4 py-2.5 rounded-xl bg-red-600 text-white text-sm font-medium flex items-center gap-2 hover:bg-red-700 transition"
            >
              <Square className="w-4 h-4" />
              Stop ({mode})
            </button>
          </div>
        </main>

        <aside className="rounded-2xl border border-zinc-800 bg-zinc-950 flex flex-col h-[420px] lg:h-auto min-w-0">
          <div className="px-4 py-3 border-b border-zinc-800 flex items-center gap-2 text-xs font-medium">
            <MessageSquare className="w-4 h-4 text-zinc-400" />
            Live Comments
          </div>

          <div className="flex-1 overflow-y-auto p-4 space-y-3">
            {comments.map((c) => (
              <div key={c.id} className="space-y-0.5">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-xs font-medium text-zinc-200">
                    {c.name}
                  </span>
                  <span className="text-[10px] text-zinc-500 shrink-0">
                    {c.time}
                  </span>
                </div>
                <p className="text-sm text-zinc-300 break-words">{c.text}</p>
              </div>
            ))}
          </div>

          <form
            onSubmit={(e) => void sendComment(e)}
            className="p-3 border-t border-zinc-800 flex gap-2"
          >
            <input
              value={commentInput}
              onChange={(e) => setCommentInput(e.target.value)}
              placeholder="Comment as Host..."
              className="flex-1 min-w-0 rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-sm focus:outline-none focus:border-zinc-600"
            />
            <button
              type="submit"
              className="p-2 rounded-lg bg-white text-black hover:bg-zinc-200 transition shrink-0"
              aria-label="Send comment"
            >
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
    <Suspense
      fallback={
        <div className="min-h-dvh bg-black text-zinc-400 flex items-center justify-center p-6 text-sm">
          Loading Host Studio...
        </div>
      }
    >
      <HostRoomContent />
    </Suspense>
  );
}
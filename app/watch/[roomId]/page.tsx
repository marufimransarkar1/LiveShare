"use client";

import React, { Suspense, useEffect, useRef, useState } from "react";
import { useParams } from "next/navigation";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { Users, MessageSquare, Send, Volume2, VolumeX } from "lucide-react";
import { getRtcConfig, getSupabaseBrowserClient } from "@/lib/realtime";

interface CommentItem {
  id: string;
  name: string;
  text: string;
  time: string;
}

function getTimeNow() {
  return new Date().toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });
}

function WatchRoomContent() {
  const params = useParams<{ roomId: string }>();
  const rawRoomId = params?.roomId;
  const roomId = decodeURIComponent(
    Array.isArray(rawRoomId)
      ? rawRoomId[0] || "live-studio-1"
      : rawRoomId || "live-studio-1"
  );

  const clientIdRef = useRef<string>("");
  const channelRef = useRef<RealtimeChannel | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const pendingIceRef = useRef<RTCIceCandidateInit[]>([]);
  const remoteStreamRef = useRef<MediaStream | null>(null);
  const hasOfferRef = useRef(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const [viewerName, setViewerName] = useState("Viewer");
  const [viewerCount, setViewerCount] = useState(0);
  const [status, setStatus] = useState("Waiting for host...");
  const [muted, setMuted] = useState(true);
  const [streamTick, setStreamTick] = useState(0);
  const [comments, setComments] = useState<CommentItem[]>([]);
  const [commentInput, setCommentInput] = useState("");

  useEffect(() => {
    const video = videoRef.current;
    const stream = remoteStreamRef.current;
    if (!video || !stream) return;

    if (video.srcObject !== stream) {
      video.srcObject = stream;
    }
    video.muted = muted;
    void video.play().catch(() => {
      video.muted = true;
      setMuted(true);
      void video.play().catch(() => {});
    });
  }, [streamTick, muted]);

  useEffect(() => {
    clientIdRef.current = `viewer-${crypto.randomUUID().slice(0, 8)}`;
    hasOfferRef.current = false;
    pendingIceRef.current = [];
    remoteStreamRef.current = null;

    let supabase;
    try {
      supabase = getSupabaseBrowserClient();
    } catch (err) {
      setStatus(err instanceof Error ? err.message : "Supabase config missing");
      return;
    }

    const channel = supabase.channel(`room:${roomId}`, {
      config: {
        presence: { key: clientIdRef.current },
        broadcast: { self: false },
      },
    });
    channelRef.current = channel;

    let retryTimer: number | null = null;
    let stopRetryTimer: number | null = null;

    const announceReady = () => {
      void channel.send({
        type: "broadcast",
        event: "viewer-ready",
        payload: { viewerId: clientIdRef.current },
      });
    };

    const startRetryLoop = () => {
      if (retryTimer) window.clearInterval(retryTimer);
      if (stopRetryTimer) window.clearTimeout(stopRetryTimer);
      announceReady();
      retryTimer = window.setInterval(() => {
        if (!hasOfferRef.current) {
          announceReady();
        }
      }, 2500);
      stopRetryTimer = window.setTimeout(() => {
        if (retryTimer) {
          window.clearInterval(retryTimer);
          retryTimer = null;
        }
      }, 25000);
    };

    const flushPendingIce = async (pc: RTCPeerConnection) => {
      const queue = pendingIceRef.current.splice(0);
      for (const candidate of queue) {
        await pc.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => {});
      }
    };

    const handlePresenceSync = () => {
      const state = channel.presenceState<{ role?: string }>();
      let count = 0;
      let hostOnline = false;
      Object.values(state).forEach((entries) => {
        entries.forEach((entry) => {
          if (entry.role === "viewer") count += 1;
          if (entry.role === "host") hostOnline = true;
        });
      });
      setViewerCount(count);
      if (hostOnline && !hasOfferRef.current) {
        announceReady();
      }
    };

    channel
      .on("presence", { event: "sync" }, handlePresenceSync)
      .on("broadcast", { event: "chat" }, ({ payload }) => {
        if (payload && typeof payload === "object") {
          setComments((prev) => [...prev, payload as CommentItem]);
        }
      })
      .on("broadcast", { event: "stream-live" }, () => {
        hasOfferRef.current = false;
        setStatus("Host started stream — connecting...");
        startRetryLoop();
      })
      .on("broadcast", { event: "host-stopped" }, () => {
        hasOfferRef.current = false;
        pcRef.current?.close();
        pcRef.current = null;
        remoteStreamRef.current = null;
        if (videoRef.current) {
          videoRef.current.srcObject = null;
        }
        setStreamTick((t) => t + 1);
        setStatus("Host stopped streaming");
      })
      .on("broadcast", { event: "webrtc-offer" }, async ({ payload }) => {
        const { from, to, offer } = payload as {
          from: string;
          to: string;
          offer: RTCSessionDescriptionInit;
        };
        if (to !== clientIdRef.current) return;

        hasOfferRef.current = true;
        if (retryTimer) {
          window.clearInterval(retryTimer);
          retryTimer = null;
        }

        pcRef.current?.close();
        pendingIceRef.current = [];
        const pc = new RTCPeerConnection(getRtcConfig());
        pcRef.current = pc;

        pc.ontrack = (event) => {
          const stream =
            event.streams[0] ??
            (() => {
              const fallback = remoteStreamRef.current ?? new MediaStream();
              if (!fallback.getTracks().some((t) => t.id === event.track.id)) {
                fallback.addTrack(event.track);
              }
              return fallback;
            })();

          remoteStreamRef.current = stream;
          setStreamTick((t) => t + 1);
          setStatus("Live");
        };

        pc.onicecandidate = (event) => {
          if (event.candidate) {
            void channel.send({
              type: "broadcast",
              event: "webrtc-ice",
              payload: {
                from: clientIdRef.current,
                to: from,
                candidate: event.candidate.toJSON(),
              },
            });
          }
        };

        pc.oniceconnectionstatechange = () => {
          if (pc.iceConnectionState === "failed") {
            setStatus("ICE failed — TURN needed");
          } else if (pc.iceConnectionState === "disconnected") {
            setStatus("Reconnecting...");
          } else if (
            pc.iceConnectionState === "connected" ||
            pc.iceConnectionState === "completed"
          ) {
            setStreamTick((t) => t + 1);
            setStatus("Live");
          }
        };

        await pc.setRemoteDescription(new RTCSessionDescription(offer));
        await flushPendingIce(pc);

        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);

        await channel.send({
          type: "broadcast",
          event: "webrtc-answer",
          payload: { from: clientIdRef.current, to: from, answer },
        });
      })
      .on("broadcast", { event: "webrtc-ice" }, async ({ payload }) => {
        const { to, candidate } = payload as {
          to: string;
          candidate: RTCIceCandidateInit;
        };
        if (to !== clientIdRef.current || !candidate) return;
        if (!pcRef.current || !pcRef.current.remoteDescription) {
          pendingIceRef.current.push(candidate);
          return;
        }
        await pcRef.current
          .addIceCandidate(new RTCIceCandidate(candidate))
          .catch(() => {});
      })
      .subscribe(async (subStatus, err) => {
        if (subStatus === "SUBSCRIBED") {
          setStatus("Connected — Waiting for stream");
          await channel.track({
            role: "viewer",
            clientId: clientIdRef.current,
            name: "Viewer",
          });
          startRetryLoop();
        } else if (subStatus === "CHANNEL_ERROR" || subStatus === "TIMED_OUT") {
          setStatus(
            `Realtime ${subStatus.toLowerCase()}${err ? `: ${err.message}` : ""}`
          );
        }
      });

    return () => {
      if (retryTimer) window.clearInterval(retryTimer);
      if (stopRetryTimer) window.clearTimeout(stopRetryTimer);
      pcRef.current?.close();
      pcRef.current = null;
      remoteStreamRef.current = null;
      void supabase.removeChannel(channel);
      channelRef.current = null;
    };
  }, [roomId]);

  const toggleMute = () => {
    const next = !muted;
    setMuted(next);
    if (videoRef.current) {
      videoRef.current.muted = next;
      void videoRef.current.play().catch(() => {});
    }
  };

  const sendComment = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = commentInput.trim();
    if (!text || !channelRef.current) return;
    const item: CommentItem = {
      id: crypto.randomUUID(),
      name: viewerName.trim() || "Viewer",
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
          <span className="w-2.5 h-2.5 rounded-full bg-red-500 animate-pulse shrink-0" />
          <span className="font-semibold text-sm truncate">{roomId}</span>
          <span className="text-xs text-zinc-400 truncate max-w-[160px] sm:max-w-none">
            {status}
          </span>
        </div>
        <div className="flex items-center gap-1.5 text-xs bg-zinc-900 border border-zinc-800 px-3 py-1.5 rounded-full">
          <Users className="w-3.5 h-3.5 text-sky-400" />
          <span>{viewerCount} watching</span>
        </div>
      </header>

      <div className="flex-1 grid grid-cols-1 lg:grid-cols-3 gap-4 p-3 sm:p-4">
        <main className="lg:col-span-2 flex flex-col gap-3 min-w-0">
          <div className="relative flex-1 min-h-[240px] sm:min-h-[340px] rounded-2xl border border-zinc-800 bg-zinc-950 overflow-hidden flex items-center justify-center">
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted={muted}
              onCanPlay={() => {
                if (videoRef.current) {
                  void videoRef.current.play().catch(() => {});
                }
              }}
              className="w-full h-full object-contain bg-black"
            />
            <button
              type="button"
              onClick={toggleMute}
              className="absolute bottom-3 right-3 sm:bottom-4 sm:right-4 px-3 py-2 rounded-lg bg-black/75 border border-zinc-700 text-xs flex items-center gap-1.5 hover:bg-black transition"
            >
              {muted ? (
                <VolumeX className="w-4 h-4" />
              ) : (
                <Volume2 className="w-4 h-4" />
              )}
              {muted ? "Unmute" : "Mute"}
            </button>
          </div>
        </main>

        <aside className="rounded-2xl border border-zinc-800 bg-zinc-950 flex flex-col h-[420px] lg:h-auto min-w-0">
          <div className="px-4 py-3 border-b border-zinc-800 flex items-center gap-2 text-xs font-medium">
            <MessageSquare className="w-4 h-4 text-zinc-400" />
            Live Chat
          </div>

          <div className="px-3 pt-3">
            <input
              value={viewerName}
              onChange={(e) => setViewerName(e.target.value)}
              placeholder="Your name..."
              className="w-full rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-xs focus:outline-none focus:border-zinc-600"
            />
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
              placeholder="Write a comment..."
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

export default function WatchRoomPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-dvh bg-black text-zinc-400 flex items-center justify-center p-6 text-sm">
          Loading Watch Room...
        </div>
      }
    >
      <WatchRoomContent />
    </Suspense>
  );
}
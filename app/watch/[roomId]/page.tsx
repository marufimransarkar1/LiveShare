"use client";

import React, { Suspense, useEffect, useRef, useState } from "react";
import { useParams } from "next/navigation";
import { io, Socket } from "socket.io-client";
import { Users, MessageSquare, Send, Volume2, VolumeX } from "lucide-react";

interface CommentItem {
  id: string;
  name: string;
  text: string;
  time: string;
}

function WatchRoomContent() {
  const params = useParams<{ roomId: string }>();
  const rawRoomId = params?.roomId;
  const roomId = decodeURIComponent(
    Array.isArray(rawRoomId)
      ? rawRoomId[0] || "live-studio-1"
      : rawRoomId || "live-studio-1"
  );

  const [viewerName, setViewerName] = useState("Viewer");
  const [viewerCount, setViewerCount] = useState(0);
  const [status, setStatus] = useState("Host-এর অপেক্ষায়...");
  const [muted, setMuted] = useState(true);
  const [comments, setComments] = useState<CommentItem[]>([]);
  const [commentInput, setCommentInput] = useState("");

  const socketRef = useRef<Socket | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    const socket = io({ path: "/socket.io" });
    socketRef.current = socket;

    socket.on("connect", () => {
      setStatus("Connected — Stream অপেক্ষায়");
      socket.emit("join-room", { roomId, role: "viewer" });
    });

    socket.on("viewer-count", (count: number) => {
      setViewerCount(count);
    });

    socket.on("new-comment", (comment: CommentItem) => {
      setComments((prev) => [...prev, comment]);
    });

    socket.on("host-left", () => {
      setStatus("Host লাইভ বন্ধ করেছে");
      if (videoRef.current) {
        videoRef.current.srcObject = null;
      }
    });

    socket.on(
      "webrtc-offer",
      async ({
        from,
        offer,
      }: {
        from: string;
        offer: RTCSessionDescriptionInit;
      }) => {
        pcRef.current?.close();
        const pc = new RTCPeerConnection();
        pcRef.current = pc;

        pc.ontrack = (event) => {
          const [stream] = event.streams;
          if (videoRef.current && stream) {
            videoRef.current.srcObject = stream;
            videoRef.current.muted = true;
            setMuted(true);
            videoRef.current.play().catch(() => {});
            setStatus("Live");
          }
        };

        pc.onicecandidate = (event) => {
          if (event.candidate) {
            socket.emit("webrtc-ice", { to: from, candidate: event.candidate });
          }
        };

        await pc.setRemoteDescription(new RTCSessionDescription(offer));
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        socket.emit("webrtc-answer", { to: from, answer });
      }
    );

    socket.on(
      "webrtc-ice",
      async ({ candidate }: { from: string; candidate: RTCIceCandidateInit }) => {
        if (pcRef.current && candidate) {
          await pcRef.current
            .addIceCandidate(new RTCIceCandidate(candidate))
            .catch(() => {});
        }
      }
    );

    return () => {
      pcRef.current?.close();
      socket.disconnect();
    };
  }, [roomId]);

  const toggleMute = () => {
    const next = !muted;
    setMuted(next);
    if (videoRef.current) {
      videoRef.current.muted = next;
      videoRef.current.play().catch(() => {});
    }
  };

  const sendComment = (e: React.FormEvent) => {
    e.preventDefault();
    const text = commentInput.trim();
    if (!text || !socketRef.current) return;
    socketRef.current.emit("send-comment", {
      roomId,
      name: viewerName.trim() || "Viewer",
      text,
    });
    setCommentInput("");
  };

  return (
    <div className="min-h-dvh bg-black text-zinc-100 flex flex-col">
      <header className="h-14 border-b border-zinc-800 px-4 flex items-center justify-between bg-zinc-950">
        <div className="flex items-center gap-2.5">
          <span className="w-2.5 h-2.5 rounded-full bg-red-500 animate-pulse" />
          <span className="font-semibold text-sm">{roomId}</span>
          <span className="text-xs text-zinc-400">{status}</span>
        </div>
        <div className="flex items-center gap-1.5 text-xs bg-zinc-900 border border-zinc-800 px-3 py-1 rounded-full">
          <Users className="w-3.5 h-3.5 text-sky-400" />
          <span>{viewerCount} watching</span>
        </div>
      </header>

      <div className="flex-1 grid grid-cols-1 lg:grid-cols-3 gap-4 p-4">
        <main className="lg:col-span-2 flex flex-col gap-3">
          <div className="relative flex-1 min-h-[280px] rounded-2xl border border-zinc-800 bg-zinc-950 overflow-hidden flex items-center justify-center">
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted={muted}
              className="w-full h-full object-contain bg-black"
            />
            <button
              type="button"
              onClick={toggleMute}
              className="absolute bottom-4 right-4 px-3 py-2 rounded-lg bg-black/75 border border-zinc-700 text-xs flex items-center gap-1.5 hover:bg-black"
            >
              {muted ? (
                <VolumeX className="w-4 h-4" />
              ) : (
                <Volume2 className="w-4 h-4" />
              )}
              {muted ? "Unmute" : "Muted"}
            </button>
          </div>
        </main>

        <aside className="rounded-2xl border border-zinc-800 bg-zinc-950 flex flex-col h-[460px] lg:h-auto">
          <div className="px-4 py-3 border-b border-zinc-800 flex items-center gap-2 text-xs font-medium">
            <MessageSquare className="w-4 h-4 text-zinc-400" />
            Live Chat
          </div>

          <div className="px-3 pt-3">
            <input
              value={viewerName}
              onChange={(e) => setViewerName(e.target.value)}
              placeholder="আপনার নাম..."
              className="w-full rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-xs focus:outline-none focus:border-zinc-600"
            />
          </div>

          <div className="flex-1 overflow-y-auto p-4 space-y-3">
            {comments.map((c) => (
              <div key={c.id} className="space-y-0.5">
                <div className="flex items-baseline justify-between">
                  <span className="text-xs font-medium text-zinc-200">
                    {c.name}
                  </span>
                  <span className="text-[10px] text-zinc-500">{c.time}</span>
                </div>
                <p className="text-sm text-zinc-300 break-words">{c.text}</p>
              </div>
            ))}
          </div>

          <form
            onSubmit={sendComment}
            className="p-3 border-t border-zinc-800 flex gap-2"
          >
            <input
              value={commentInput}
              onChange={(e) => setCommentInput(e.target.value)}
              placeholder="কমেন্ট লিখুন..."
              className="flex-1 rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-sm focus:outline-none focus:border-zinc-600"
            />
            <button
              type="submit"
              className="p-2 rounded-lg bg-white text-black hover:bg-zinc-200 transition"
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
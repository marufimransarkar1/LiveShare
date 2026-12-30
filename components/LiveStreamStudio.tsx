"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Camera,
  CameraOff,
  Mic,
  MicOff,
  MonitorUp,
  MonitorOff,
  PhoneOff,
  MessageSquare,
  Users,
  Copy,
  Check,
  Send,
  X,
  Maximize2,
  Link2,
} from "lucide-react";
import type Peer from "peerjs";
import type { DataConnection, MediaConnection } from "peerjs";

interface ChatMessage {
  id: string;
  sender: string;
  text: string;
  time: string;
}

interface Participant {
  id: string;
  name: string;
  role: "Host" | "Viewer";
}

interface ChatPayload {
  type: "chat";
  sender: string;
  text: string;
  time: string;
}

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:global.stun.twilio.com:3478" },
  ],
};

function getTimeNow() {
  return new Date().toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });
}

function isChatPayload(data: unknown): data is ChatPayload {
  if (!data || typeof data !== "object") return false;
  const obj = data as Record<string, unknown>;
  return (
    obj.type === "chat" &&
    typeof obj.sender === "string" &&
    typeof obj.text === "string" &&
    typeof obj.time === "string"
  );
}

export default function LiveStreamStudio() {
  // Connection / Room state
  const [role, setRole] = useState<"host" | "viewer" | null>(null);
  const [roomId, setRoomId] = useState("");
  const [joinInput, setJoinInput] = useState("");
  const [status, setStatus] = useState("Idle");
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Media state
  const [camEnabled, setCamEnabled] = useState(false);
  const [micEnabled, setMicEnabled] = useState(false);
  const [screenSharing, setScreenSharing] = useState(false);
  const [remoteStreamVersion, setRemoteStreamVersion] = useState(0);

  // Refs for WebRTC & streams
  const peerRef = useRef<Peer | null>(null);
  const dataConnsRef = useRef(new Map<string, DataConnection>());
  const mediaCallsRef = useRef(new Map<string, MediaConnection>());
  const localCamStreamRef = useRef<MediaStream | null>(null);
  const localScreenStreamRef = useRef<MediaStream | null>(null);
  const remoteStreamRef = useRef<MediaStream | null>(null);

  const mainVideoRef = useRef<HTMLVideoElement | null>(null);
  const pipVideoRef = useRef<HTMLVideoElement | null>(null);

  // UI state
  const [activeTab, setActiveTab] = useState<"chat" | "participants">("chat");
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: "welcome",
      sender: "System",
      text: "Host a room or join with a Room ID to stream live over the internet.",
      time: "--:--",
    },
  ]);
  const [chatInput, setChatInput] = useState("");
  const [participants, setParticipants] = useState<Participant[]>([]);

  const addMessage = useCallback((sender: string, text: string) => {
    setMessages((prev) => [
      ...prev,
      { id: crypto.randomUUID(), sender, text, time: getTimeNow() },
    ]);
  }, []);

  const cleanupAll = useCallback(() => {
    localCamStreamRef.current?.getTracks().forEach((t) => t.stop());
    localScreenStreamRef.current?.getTracks().forEach((t) => t.stop());
    localCamStreamRef.current = null;
    localScreenStreamRef.current = null;
    remoteStreamRef.current = null;
    mediaCallsRef.current.forEach((c) => c.close());
    mediaCallsRef.current.clear();
    dataConnsRef.current.forEach((c) => c.close());
    dataConnsRef.current.clear();
    peerRef.current?.destroy();
    peerRef.current = null;
    setRemoteStreamVersion(0);
  }, []);

  // Hydrate initial timestamp & read ?room= query param
  useEffect(() => {
    setMessages((prev) =>
      prev.map((m) => (m.id === "welcome" ? { ...m, time: getTimeNow() } : m)),
    );
    const params = new URLSearchParams(window.location.search);
    const urlRoom = params.get("room");
    if (urlRoom) {
      setJoinInput(urlRoom);
    }
  }, []);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      cleanupAll();
    };
  }, [cleanupAll]);

  const getActiveBroadcastStream = useCallback(() => {
    if (screenSharing && localScreenStreamRef.current) {
      return localScreenStreamRef.current;
    }
    if (camEnabled && localCamStreamRef.current) {
      return localCamStreamRef.current;
    }
    return null;
  }, [camEnabled, screenSharing]);

  // Attach host or viewer stream to video elements
  useEffect(() => {
    const videoEl = mainVideoRef.current;
    if (!videoEl) return;

    if (role === "host") {
      if (screenSharing && localScreenStreamRef.current) {
        videoEl.srcObject = localScreenStreamRef.current;
        if (pipVideoRef.current && localCamStreamRef.current && camEnabled) {
          pipVideoRef.current.srcObject = localCamStreamRef.current;
        }
      } else if (camEnabled && localCamStreamRef.current) {
        videoEl.srcObject = localCamStreamRef.current;
      } else {
        videoEl.srcObject = null;
      }
      videoEl.play().catch(() => {});
    } else if (role === "viewer") {
      const stream = remoteStreamRef.current;
      if (stream) {
        videoEl.srcObject = stream;
        videoEl.play().catch(() => {
          videoEl.muted = true;
          videoEl.play().catch(() => {});
        });
      }
    }
  }, [role, screenSharing, camEnabled, remoteStreamVersion]);

  const broadcastChat = (sender: string, text: string) => {
    const payload: ChatPayload = {
      type: "chat",
      sender,
      text,
      time: getTimeNow(),
    };
    dataConnsRef.current.forEach((conn) => {
      if (conn.open) conn.send(payload);
    });
  };

  const callViewerWithStream = (viewerId: string, stream: MediaStream) => {
    const peer = peerRef.current;
    if (!peer) return;
    const existing = mediaCallsRef.current.get(viewerId);
    if (existing) existing.close();
    const call = peer.call(viewerId, stream);
    mediaCallsRef.current.set(viewerId, call);
  };

  const callAllViewers = (streamOverride?: MediaStream | null) => {
    const stream =
      streamOverride !== undefined
        ? streamOverride
        : getActiveBroadcastStream();
    if (!peerRef.current || !stream) return;

    dataConnsRef.current.forEach((_conn, viewerId) => {
      callViewerWithStream(viewerId, stream);
    });
  };

  // ---- HOST A ROOM ----
  const startHosting = async () => {
    cleanupAll();
    setError(null);
    setStatus("Creating room...");
    try {
      const { default: Peer } = await import("peerjs");
      const peer = new Peer({ config: RTC_CONFIG });
      peerRef.current = peer;

      peer.on("open", (id) => {
        setRole("host");
        setRoomId(id);
        setStatus("Live (Host)");
        setParticipants([{ id, name: "You (Host)", role: "Host" }]);
        addMessage("System", `Room created! Share ID: ${id}`);
      });

      peer.on("connection", (conn) => {
        dataConnsRef.current.set(conn.peer, conn);
        setParticipants((prev) => {
          if (prev.some((p) => p.id === conn.peer)) return prev;
          return [
            ...prev,
            {
              id: conn.peer,
              name: `Viewer ${conn.peer.slice(0, 5)}`,
              role: "Viewer",
            },
          ];
        });
        addMessage("System", `Viewer joined (${conn.peer.slice(0, 5)})`);

        const attachHandlers = () => {
          const stream = getActiveBroadcastStream();
          if (stream) {
            callViewerWithStream(conn.peer, stream);
          }
        };

        if (conn.open) {
          attachHandlers();
        } else {
          conn.on("open", attachHandlers);
        }

        conn.on("data", (data: unknown) => {
          if (isChatPayload(data)) {
            addMessage(data.sender, data.text);
            dataConnsRef.current.forEach((c) => {
              if (c.peer !== conn.peer && c.open) c.send(data);
            });
          }
        });

        conn.on("close", () => {
          dataConnsRef.current.delete(conn.peer);
          mediaCallsRef.current.get(conn.peer)?.close();
          mediaCallsRef.current.delete(conn.peer);
          setParticipants((prev) => prev.filter((p) => p.id !== conn.peer));
          addMessage("System", `Viewer left (${conn.peer.slice(0, 5)})`);
        });
      });

      peer.on("error", (err) => {
        setError(`Connection error: ${err.message}`);
        setStatus("Error");
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to start room.");
      setStatus("Idle");
    }
  };

  // ---- JOIN A ROOM ----
  const joinRoom = async () => {
    const targetId = joinInput.trim();
    if (!targetId) {
      setError("Please enter a valid Room ID.");
      return;
    }
    cleanupAll();
    setError(null);
    setStatus("Connecting to host...");
    try {
      const { default: Peer } = await import("peerjs");
      const peer = new Peer({ config: RTC_CONFIG });
      peerRef.current = peer;

      peer.on("open", (myId) => {
        setRole("viewer");
        setRoomId(targetId);
        setParticipants([
          { id: targetId, name: "Host", role: "Host" },
          { id: myId, name: "You (Viewer)", role: "Viewer" },
        ]);

        const conn = peer.connect(targetId, { reliable: true });
        dataConnsRef.current.set(targetId, conn);

        conn.on("open", () => {
          setStatus("Connected to Host");
          addMessage(
            "System",
            "Connected! Waiting for host video or screen share...",
          );
        });

        conn.on("data", (data: unknown) => {
          if (isChatPayload(data)) {
            addMessage(data.sender, data.text);
          }
        });

        conn.on("close", () => {
          setStatus("Host disconnected");
          addMessage("System", "Host ended the stream.");
        });
      });

      peer.on("call", (call) => {
        call.answer();
        call.on("stream", (remoteStream) => {
          remoteStreamRef.current = remoteStream;
          setRemoteStreamVersion((v) => v + 1);
          setStatus("Receiving Live Stream");
        });
        call.on("error", (err) => {
          setError(`Stream error: ${err.message}`);
        });
        mediaCallsRef.current.set(call.peer, call);
      });

      peer.on("error", (err) => {
        setError(`Could not connect: ${err.message}`);
        setStatus("Error");
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to join room.");
      setStatus("Idle");
    }
  };

  // ---- HOST MEDIA CONTROLS ----
  const ensureCamStream = async () => {
    if (localCamStreamRef.current) return localCamStreamRef.current;
    const stream = await navigator.mediaDevices.getUserMedia({
      video: true,
      audio: true,
    });
    localCamStreamRef.current = stream;
    return stream;
  };

  const toggleCamera = async () => {
    if (role !== "host") return;
    setError(null);
    try {
      if (camEnabled) {
        localCamStreamRef.current
          ?.getVideoTracks()
          .forEach((t) => (t.enabled = false));
        setCamEnabled(false);
      } else {
        const stream = await ensureCamStream();
        stream.getVideoTracks().forEach((t) => (t.enabled = true));
        if (!micEnabled) {
          stream.getAudioTracks().forEach((t) => (t.enabled = false));
        }
        setCamEnabled(true);
        if (!screenSharing) {
          callAllViewers(stream);
        }
      }
    } catch {
      setError("Camera permission denied or unavailable.");
    }
  };

  const toggleMic = async () => {
    if (role !== "host") return;
    setError(null);
    try {
      if (micEnabled) {
        localCamStreamRef.current
          ?.getAudioTracks()
          .forEach((t) => (t.enabled = false));
        setMicEnabled(false);
      } else {
        const stream = await ensureCamStream();
        stream.getAudioTracks().forEach((t) => (t.enabled = true));
        if (!camEnabled) {
          stream.getVideoTracks().forEach((t) => (t.enabled = false));
        }
        setMicEnabled(true);
        if (!screenSharing) {
          callAllViewers(stream);
        }
      }
    } catch {
      setError("Microphone permission denied or unavailable.");
    }
  };

  const toggleScreenShare = async () => {
    if (role !== "host") return;
    setError(null);

    if (screenSharing) {
      localScreenStreamRef.current?.getTracks().forEach((t) => t.stop());
      localScreenStreamRef.current = null;
      setScreenSharing(false);
      if (camEnabled && localCamStreamRef.current) {
        callAllViewers(localCamStreamRef.current);
      }
      return;
    }

    if (!navigator.mediaDevices?.getDisplayMedia) {
      setError("Screen sharing is not supported on this device/browser.");
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: true,
      });
      localScreenStreamRef.current = stream;
      setScreenSharing(true);
      callAllViewers(stream);

      stream.getVideoTracks()[0].onended = () => {
        localScreenStreamRef.current = null;
        setScreenSharing(false);
        if (camEnabled && localCamStreamRef.current) {
          callAllViewers(localCamStreamRef.current);
        }
      };
    } catch {
      setError("Screen sharing was cancelled or blocked.");
    }
  };

  const handleCopyInvite = () => {
    const shareUrl = `${window.location.origin}${window.location.pathname}?room=${encodeURIComponent(roomId)}`;
    navigator.clipboard?.writeText(shareUrl).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleSendMessage = (e: React.FormEvent) => {
    e.preventDefault();
    const text = chatInput.trim();
    if (!text) return;
    const sender = role === "host" ? "Host" : "Viewer";
    addMessage(`You (${sender})`, text);
    broadcastChat(sender, text);
    setChatInput("");
  };

  const leaveRoom = () => {
    cleanupAll();
    setRole(null);
    setRoomId("");
    setStatus("Idle");
    setCamEnabled(false);
    setMicEnabled(false);
    setScreenSharing(false);
    setParticipants([]);
    setMobileDrawerOpen(false);
  };

  const sidebarContent = (
    <>
      <div className="flex border-b border-zinc-800 shrink-0">
        <button
          type="button"
          onClick={() => setActiveTab("chat")}
          className={`flex-1 py-3 text-xs font-medium flex items-center justify-center gap-1.5 border-b-2 transition ${
            activeTab === "chat"
              ? "border-white text-white"
              : "border-transparent text-zinc-400 hover:text-zinc-200"
          }`}
        >
          <MessageSquare className="w-3.5 h-3.5" />
          Chat
        </button>
        <button
          type="button"
          onClick={() => setActiveTab("participants")}
          className={`flex-1 py-3 text-xs font-medium flex items-center justify-center gap-1.5 border-b-2 transition ${
            activeTab === "participants"
              ? "border-white text-white"
              : "border-transparent text-zinc-400 hover:text-zinc-200"
          }`}
        >
          <Users className="w-3.5 h-3.5" />
          People ({participants.length})
        </button>
      </div>

      {activeTab === "chat" ? (
        <>
          <div className="flex-1 overflow-y-auto p-4 space-y-3">
            {messages.map((msg) => (
              <div key={msg.id} className="space-y-0.5">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-xs font-medium text-zinc-200">
                    {msg.sender}
                  </span>
                  <span className="text-[10px] text-zinc-500 shrink-0">
                    {msg.time}
                  </span>
                </div>
                <p className="text-sm text-zinc-300 leading-relaxed break-words">
                  {msg.text}
                </p>
              </div>
            ))}
          </div>
          <form
            onSubmit={handleSendMessage}
            className="p-3 border-t border-zinc-800 flex gap-2 shrink-0"
          >
            <input
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
              placeholder="Send a message..."
              className="flex-1 min-w-0 bg-zinc-900 border border-zinc-800 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-zinc-600"
            />
            <button
              type="submit"
              className="p-2 rounded-lg bg-white text-black hover:bg-zinc-200 transition shrink-0"
              aria-label="Send message"
            >
              <Send className="w-4 h-4" />
            </button>
          </form>
        </>
      ) : (
        <div className="p-4 space-y-2 overflow-y-auto">
          {participants.map((p) => (
            <div
              key={p.id}
              className="flex items-center justify-between p-2.5 rounded-lg bg-zinc-900/70 border border-zinc-800"
            >
              <div className="min-w-0">
                <p className="text-sm font-medium truncate">{p.name}</p>
                <p className="text-xs text-zinc-500">{p.role}</p>
              </div>
            </div>
          ))}
        </div>
      )}
    </>
  );

  // ---- LOBBY SCREEN ----
  if (!role) {
    return (
      <div className="min-h-dvh bg-black text-zinc-100 flex items-center justify-center p-4 sm:p-6">
        <div className="w-full max-w-md rounded-2xl border border-zinc-800 bg-zinc-950 p-6 sm:p-8 space-y-6">
          <div className="space-y-1 text-center">
            <h1 className="text-xl sm:text-2xl font-semibold tracking-tight">
              Live Video &amp; Screen Studio
            </h1>
            <p className="text-sm text-zinc-400">
              Start a room to broadcast live or join someone else&apos;s room.
            </p>
          </div>

          {error && (
            <div className="bg-red-950/60 border border-red-800 text-red-200 px-3 py-2 rounded-lg text-xs">
              {error}
            </div>
          )}

          <button
            type="button"
            onClick={startHosting}
            className="w-full py-2.5 rounded-lg bg-white text-black font-medium hover:bg-zinc-200 transition"
          >
            Start Live Room (Host)
          </button>

          <div className="relative flex items-center">
            <div className="flex-grow border-t border-zinc-800" />
            <span className="mx-3 text-xs text-zinc-500">OR JOIN</span>
            <div className="flex-grow border-t border-zinc-800" />
          </div>

          <div className="flex flex-col sm:flex-row gap-2">
            <input
              value={joinInput}
              onChange={(e) => setJoinInput(e.target.value)}
              placeholder="Paste Room ID..."
              className="flex-1 min-w-0 bg-zinc-900 border border-zinc-800 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-zinc-600"
            />
            <button
              type="button"
              onClick={joinRoom}
              className="px-4 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-sm font-medium transition shrink-0"
            >
              Join
            </button>
          </div>
          <p className="text-center text-xs text-zinc-500">Status: {status}</p>
        </div>
      </div>
    );
  }

  // ---- ACTIVE STUDIO ----
  return (
    <div className="h-dvh w-full bg-black text-zinc-100 flex flex-col overflow-hidden">
      <header className="min-h-14 border-b border-zinc-800 bg-zinc-950/80 backdrop-blur px-3 sm:px-4 py-2 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 sm:gap-3 min-w-0">
          <div className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse shrink-0" />
          <span className="font-semibold tracking-tight text-sm whitespace-nowrap">
            {role === "host" ? "Hosting Live" : "Watching Live"}
          </span>
          <button
            type="button"
            onClick={handleCopyInvite}
            className="flex items-center gap-1.5 text-xs bg-zinc-900 border border-zinc-800 px-2.5 py-1 rounded-md text-zinc-300 hover:bg-zinc-800 transition min-w-0"
            title="Copy invite link"
          >
            <Link2 className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate max-w-[100px] sm:max-w-[180px]">
              {roomId}
            </span>
            {copied ? (
              <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            ) : (
              <Copy className="w-3.5 h-3.5 shrink-0" />
            )}
          </button>
        </div>

        <div className="flex items-center gap-2">
          <span className="text-xs text-zinc-400 hidden sm:inline">
            {status}
          </span>
          <button
            type="button"
            onClick={() => setMobileDrawerOpen((v) => !v)}
            className="md:hidden flex items-center gap-1.5 text-xs bg-zinc-900 border border-zinc-800 px-2.5 py-1.5 rounded-md text-zinc-200"
          >
            <MessageSquare className="w-3.5 h-3.5" />
            Panel ({participants.length})
          </button>
        </div>
      </header>

      <div className="flex-1 flex overflow-hidden relative">
        <main className="flex-1 flex flex-col p-3 sm:p-4 gap-3 sm:gap-4 overflow-hidden min-w-0">
          {error && (
            <div className="flex items-center justify-between gap-2 bg-red-950/60 border border-red-800 text-red-200 px-3 sm:px-4 py-2 rounded-lg text-xs sm:text-sm shrink-0">
              <span className="break-words">{error}</span>
              <button
                type="button"
                onClick={() => setError(null)}
                aria-label="Dismiss error"
              >
                <X className="w-4 h-4 shrink-0" />
              </button>
            </div>
          )}

          <div className="relative flex-1 rounded-2xl border border-zinc-800 bg-zinc-950 overflow-hidden flex items-center justify-center min-h-0">
            <video
              ref={mainVideoRef}
              autoPlay
              playsInline
              muted={role === "host"}
              className="w-full h-full object-contain bg-black"
            />
            {role === "host" && !camEnabled && !screenSharing && (
              <div className="absolute text-center space-y-2 text-zinc-500 px-4">
                <MonitorUp className="w-10 h-10 mx-auto opacity-40" />
                <p className="text-sm">
                  Turn on your camera or share your screen to go live
                </p>
              </div>
            )}
            {role === "host" && screenSharing && camEnabled && (
              <div className="absolute bottom-3 right-3 sm:bottom-4 sm:right-4 w-32 sm:w-48 aspect-video rounded-xl overflow-hidden border border-zinc-700 bg-black shadow-2xl">
                <video
                  ref={pipVideoRef}
                  autoPlay
                  playsInline
                  muted
                  className="w-full h-full object-cover"
                />
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-center gap-2 sm:gap-3 py-1 shrink-0">
            {role === "host" && (
              <>
                <button
                  type="button"
                  onClick={toggleMic}
                  className={`p-3 rounded-full border transition ${
                    micEnabled
                      ? "bg-zinc-900 border-zinc-700 hover:bg-zinc-800"
                      : "bg-red-600 border-red-500 hover:bg-red-700"
                  }`}
                  aria-label={
                    micEnabled ? "Mute microphone" : "Unmute microphone"
                  }
                >
                  {micEnabled ? (
                    <Mic className="w-5 h-5" />
                  ) : (
                    <MicOff className="w-5 h-5" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={toggleCamera}
                  className={`p-3 rounded-full border transition ${
                    camEnabled
                      ? "bg-zinc-900 border-zinc-700 hover:bg-zinc-800"
                      : "bg-red-600 border-red-500 hover:bg-red-700"
                  }`}
                  aria-label={camEnabled ? "Turn camera off" : "Turn camera on"}
                >
                  {camEnabled ? (
                    <Camera className="w-5 h-5" />
                  ) : (
                    <CameraOff className="w-5 h-5" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={toggleScreenShare}
                  className={`p-3 rounded-full border transition ${
                    screenSharing
                      ? "bg-emerald-600 border-emerald-500 hover:bg-emerald-700"
                      : "bg-zinc-900 border-zinc-700 hover:bg-zinc-800"
                  }`}
                  aria-label={
                    screenSharing ? "Stop screen share" : "Share screen"
                  }
                >
                  {screenSharing ? (
                    <MonitorOff className="w-5 h-5" />
                  ) : (
                    <MonitorUp className="w-5 h-5" />
                  )}
                </button>
              </>
            )}

            <button
              type="button"
              onClick={() => mainVideoRef.current?.requestFullscreen?.()}
              className="p-3 rounded-full border bg-zinc-900 border-zinc-700 hover:bg-zinc-800 transition"
              aria-label="Fullscreen"
            >
              <Maximize2 className="w-5 h-5" />
            </button>

            <button
              type="button"
              onClick={leaveRoom}
              className="ml-1 sm:ml-2 px-4 py-2.5 rounded-full bg-red-600 hover:bg-red-700 text-sm font-medium flex items-center gap-2 transition"
            >
              <PhoneOff className="w-4 h-4" />
              Leave
            </button>
          </div>
        </main>

        {/* Desktop Sidebar */}
        <aside className="w-80 border-l border-zinc-800 bg-zinc-950 flex-col shrink-0 hidden md:flex">
          {sidebarContent}
        </aside>

        {/* Mobile Drawer */}
        {mobileDrawerOpen && (
          <div className="md:hidden fixed inset-0 z-50 bg-black/70 flex justify-end">
            <div className="w-full max-w-sm bg-zinc-950 border-l border-zinc-800 flex flex-col h-full">
              <div className="h-12 px-4 border-b border-zinc-800 flex items-center justify-between shrink-0">
                <span className="text-xs font-medium text-zinc-300">
                  Room Panel
                </span>
                <button
                  type="button"
                  onClick={() => setMobileDrawerOpen(false)}
                  aria-label="Close panel"
                >
                  <X className="w-4 h-4 text-zinc-400" />
                </button>
              </div>
              {sidebarContent}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

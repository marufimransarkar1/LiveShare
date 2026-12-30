import { createServer } from "http";
import { parse } from "url";
import next from "next";
import { Server } from "socket.io";

const dev = process.env.NODE_ENV !== "production";
const hostname = "0.0.0.0";
const port = parseInt(process.env.PORT || "3000", 10);

const app = next({ dev, hostname, port });
const handle = app.getRequestHandler();

// রুম অনুযায়ী Host ও Viewer ট্র্যাক করার জন্য মেমরি স্টোর
const rooms = new Map();

function getRoom(roomId) {
  if (!rooms.has(roomId)) {
    rooms.set(roomId, { hostId: null, viewers: new Set() });
  }
  return rooms.get(roomId);
}

app.prepare().then(() => {
  const httpServer = createServer((req, res) => {
    const parsedUrl = parse(req.url, true);
    handle(req, res, parsedUrl);
  });

  const io = new Server(httpServer, {
    cors: { origin: "*" },
  });

  io.on("connection", (socket) => {
    socket.on("join-room", ({ roomId, role }) => {
      socket.join(roomId);
      socket.data.roomId = roomId;
      socket.data.role = role;

      const room = getRoom(roomId);

      if (role === "host") {
        room.hostId = socket.id;
        // আগে থেকে কোনো viewer থাকলে host-কে তাদের লিস্ট পাঠান
        room.viewers.forEach((viewerId) => {
          socket.emit("viewer-joined", { viewerId });
        });
      } else {
        room.viewers.add(socket.id);
        if (room.hostId) {
          io.to(room.hostId).emit("viewer-joined", { viewerId: socket.id });
        }
      }

      // সবার কাছে লাইভ viewer count আপডেট করুন
      io.to(roomId).emit("viewer-count", room.viewers.size);
    });

    // WebRTC Signaling (Host -> Viewer Offer, Viewer -> Host Answer, ICE Candidates)
    socket.on("webrtc-offer", ({ to, offer }) => {
      io.to(to).emit("webrtc-offer", { from: socket.id, offer });
    });

    socket.on("webrtc-answer", ({ to, answer }) => {
      io.to(to).emit("webrtc-answer", { from: socket.id, answer });
    });

    socket.on("webrtc-ice", ({ to, candidate }) => {
      io.to(to).emit("webrtc-ice", { from: socket.id, candidate });
    });

    // Live Comment
    socket.on("send-comment", ({ roomId, name, text }) => {
      io.to(roomId).emit("new-comment", {
        id: Date.now() + Math.random().toString(36).slice(2, 6),
        name: name || "Viewer",
        text,
        time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
      });
    });

    socket.on("disconnect", () => {
      const { roomId, role } = socket.data;
      if (!roomId || !rooms.has(roomId)) return;

      const room = rooms.get(roomId);
      if (role === "host" && room.hostId === socket.id) {
        room.hostId = null;
        io.to(roomId).emit("host-left");
      } else {
        room.viewers.delete(socket.id);
      }

      io.to(roomId).emit("viewer-count", room.viewers.size);
      if (!room.hostId && room.viewers.size === 0) {
        rooms.delete(roomId);
      }
    });
  });

  httpServer.listen(port, hostname, () => {
    console.log(`> Ready on http://localhost:${port}`);
  });
});
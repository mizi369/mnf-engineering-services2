import express from "express";
import { createServer as createViteServer } from "vite";
import path from "path";
import { Client, LocalAuth } from "whatsapp-web.js";
import QRCode from "qrcode";
import { Server } from "socket.io";
import { createServer } from "http";

async function startServer() {
  const app = express();
  const httpServer = createServer(app);
  const io = new Server(httpServer, {
    cors: {
      origin: "*",
      methods: ["GET", "POST"]
    }
  });
  const PORT = 3000;

  let qrCodeDataUrl: string | null = null;
  let isReady = false;
  let profilePicUrl: string | null = null;

  const client = new Client({
    authStrategy: new LocalAuth(),
    puppeteer: {
      headless: true,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-accelerated-2d-canvas',
        '--no-first-run',
        '--no-zygote',
        '--single-process',
        '--disable-gpu'
      ]
    }
  });

  client.on('qr', async (qr) => {
    console.log('QR RECEIVED', qr);
    try {
      qrCodeDataUrl = await QRCode.toDataURL(qr);
      io.emit('qr-code', qrCodeDataUrl);
      io.emit('stage-update', 'SCAN_QR');
    } catch (err) {
      console.error('Failed to generate QR code data URL', err);
    }
  });

  client.on('ready', async () => {
    console.log('Client is ready!');
    isReady = true;
    qrCodeDataUrl = null;
    
    try {
      const contact = await client.getContactById(client.info.wid._serialized);
      profilePicUrl = await contact.getProfilePicUrl();
      console.log('Profile Pic URL:', profilePicUrl);
      
      io.emit('admin-info', {
        name: client.info.pushname || 'Admin',
        phone: client.info.wid.user,
        image: profilePicUrl
      });
      io.emit('stage-update', 'READY');
    } catch (err) {
      console.error('Failed to get profile pic', err);
      io.emit('stage-update', 'READY');
    }
  });

  client.on('authenticated', () => {
      console.log('AUTHENTICATED');
      io.emit('stage-update', 'AUTHENTICATED');
  });

  client.on('auth_failure', msg => {
      console.error('AUTHENTICATION FAILURE', msg);
      io.emit('stage-update', 'AUTH_FAILURE');
  });

  client.on('disconnected', (reason) => {
    console.log('Client was logged out', reason);
    isReady = false;
    profilePicUrl = null;
    io.emit('stage-update', 'OFFLINE');
    client.initialize();
  });

  io.on('connection', (socket) => {
    console.log('A user connected:', socket.id);
    
    // Send current status immediately
    socket.emit('stage-update', isReady ? 'READY' : (qrCodeDataUrl ? 'SCAN_QR' : 'INITIALIZING'));
    if (qrCodeDataUrl) {
      socket.emit('qr-code', qrCodeDataUrl);
    }
    if (isReady) {
       io.emit('admin-info', {
        name: client.info.pushname || 'Admin',
        phone: client.info.wid.user,
        image: profilePicUrl
      });
    }

    socket.on('disconnect', () => {
      console.log('User disconnected:', socket.id);
    });
  });

  // Start initializing the client
  client.initialize().catch(err => {
    console.error('Failed to initialize WhatsApp client:', err);
  });

  // API Routes
  app.get("/api/whatsapp/status", (req, res) => {
    res.json({
      isReady,
      qrCode: qrCodeDataUrl,
      profilePicUrl
    });
  });

  app.post("/api/whatsapp/logout", async (req, res) => {
    try {
      await client.logout();
      isReady = false;
      profilePicUrl = null;
      qrCodeDataUrl = null;
      io.emit('whatsapp-status', 'DISCONNECTED');
      res.json({ success: true });
    } catch (err) {
      res.status(500).json({ error: 'Failed to logout' });
    }
  });

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  httpServer.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();

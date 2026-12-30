// index.js — Express server for Auth & Admin integration

if (!process.env.JWT_SECRET) throw new Error('JWT_SECRET is required');


const express = require('express');
const http = require('http');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const prisma = require('./src/lib/db');

// Import new routers
const authRoutes = require('./src/routes/auth');
const adminRoutes = require('./src/routes/admin');

const PORT = process.env.PORT || 4000;
const CORS_ORIGIN = process.env.CORS_ORIGIN || 'http://localhost:3000';

const app = express();
const server = http.createServer(app);

// CORS for REST endpoints - desktop origin
app.use(cors({ origin: CORS_ORIGIN, credentials: true }));
app.use(express.json({ limit: '50mb' })); 

// Mount Auth & Admin Routes
app.use('/api/auth', authRoutes);
app.use('/api/admin', adminRoutes);

// ── Start server ─────────────────────────────────────────────

const startServer = async () => {
  try {
    server.listen(PORT, process.env.HOST || '127.0.0.1', () => {
      console.log(`\n  ⚡ AIwithKashan Auth Server`);
      console.log(`  ├─ Auth API:   http://localhost:${PORT}/api/auth`);
      console.log(`  ├─ Admin API:  http://localhost:${PORT}/api/admin`);
      console.log(`  └─ CORS:       ${CORS_ORIGIN}\n`);
    });
  } catch (err) {
    console.error('Failed to start server:', err);
  }
};

startServer();

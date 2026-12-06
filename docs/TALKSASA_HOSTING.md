# GADSA CYBER TIMER — TalkSasa Host & Servers Deployment Guide

All GADSA Cyber Timer platform data, tenant records, settings, access controls, workstation control commands, and operator authentication are architected to run directly on **TalkSasa Host & Servers** without requiring third-party authentication providers.

---

## 1. TalkSasa Server Environment Variables

Configure the following environment variables in your TalkSasa server environment (e.g., `/etc/gadsa-cyber-timer/.env` with `chmod 600` — never commit real secrets to Git):

```env
NODE_ENV=production
APP_URL=https://cybertimer.gadsasystems.co.ke

# TalkSasa Host & Storage Binding
TALKSASA_HOST=talksasa-primary.gadsasystems.co.ke
TALKSASA_SERVER_REGION=Nairobi-DC1
TALKSASA_DATA_DIR=/var/lib/gadsa-cyber-timer/data
DATABASE_URL=postgresql://gadsa_app:<STRONG_DB_PASSWORD>@127.0.0.1:5432/gadsa_cyber_timer

# Cryptographic Keys (generate via: openssl rand -hex 32)
GADSA_SESSION_SECRET=<64_HEX_CHARS>
GADSA_COMMAND_SIGNING_SECRET=<64_HEX_CHARS>

# SADC Super Admin Account
GADSA_SUPER_ADMIN_EMAIL=sadc@gadsasystems.co.ke
GADSA_SUPER_ADMIN_PASSWORD=<SET_IN_TALKSASA_SERVER_SECRETS>
```

> **Security Note:** When `GADSA_SUPER_ADMIN_PASSWORD` is configured on the TalkSasa server, it takes precedence over any first-run claimed hash and disables the one-time SADC claim endpoint automatically.

---

## 2. PostgreSQL Setup on TalkSasa Server

Run the included 29-table multi-tenant PostgreSQL + Row Level Security (RLS) migrations on your TalkSasa database server:

```bash
psql "$DATABASE_URL" -f database/postgres/001_initial_schema.sql
psql "$DATABASE_URL" -f database/postgres/002_rls_policies.sql
psql "$DATABASE_URL" -f database/postgres/003_seed_data.sql
```

---

## 3. Build & Run on TalkSasa Host (Node.js 20+)

```bash
npm ci
npm run build
NODE_ENV=production npm start
```

The server listens on port `3000` (HTTP REST + WebSocket `/ws/agent` and `/ws/console`).

---

## 4. Nginx Reverse Proxy + TLS on TalkSasa Host

Proxy HTTPS traffic and WebSocket upgrades (`/ws/agent` & `/ws/console`) to `127.0.0.1:3000`:

```nginx
server {
    listen 443 ssl http2;
    server_name cybertimer.gadsasystems.co.ke;

    ssl_certificate /etc/letsencrypt/live/cybertimer.gadsasystems.co.ke/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/cybertimer.gadsasystems.co.ke/privkey.pem;

    location /ws/ {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_read_timeout 3600s;
    }

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    }
}
```

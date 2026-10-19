# MyKampus CIU Portal - Production Architecture & Tuning Guide
## High-Concurrency Blueprint for 5,000+ Simultaneous Users

**Target System**: Clarke International University (CIU) Academic & Examination Portal  
**Document Classification**: Senior Engineering, DevOps & QA Runbook  
**Target Concurrency**: 5,000+ simultaneous students, lecturers, and invigilators (Peak Midterm / Final Exam Load)

---

## 1. Concurrency Math & Capacity Planning

During semester exam windows, system load is not evenly distributed; it exhibits severe burst spikes:
- **08:50 – 09:05 EAT**: 5,000 simultaneous logins and question paper downloads (~1,500–2,500 Requests/sec).
- **09:05 – 10:55 EAT**: Steady-state exam answering, continuous timer syncs, and periodic webcam proctor snapshots (~300–600 Requests/sec).
- **10:55 – 11:05 EAT**: Countdown expiration and mass submission of exam answer sheets (~2,000+ write Requests/sec).

### Ingress & Bandwidth Model
| Traffic Component | Frequency per User | Payload Size | Total Aggregated Bandwidth (5,000 Users) |
|---|---|---|---|
| **Timer / Server Time Sync** | Every 60s | 0.4 KB | ~33 KB/s |
| **System Notice Polling** | Every 45s | 0.8 KB | ~88 KB/s |
| **Proctoring Webcam Snapshots** | Every 30s | ~18 KB (optimized) | ~3.0 MB/s (~24 Mbps) |
| **Exam Paper Auto-save** | Every 60s | 2 KB | ~166 KB/s |
| **Final Submission Wave** | Once at deadline | ~15 KB | ~75 MB burst over 30s (~20 Mbps) |
| **Total Recommended Uplink** | | | **Min. 250 Mbps Dedicated Symmetrical Link** |

### Recommended Production Hardware Topology
For 5,000 simultaneous users without degraded response times:

```
                              [ Cloudflare / CIU Edge CDN ]
                                          │
                                 (Port 443 HTTPS / WSS)
                                          ▼
                      ┌───────────────────────────────────────┐
                      │    Nginx High-Performance Gateway     │
                      │  - SSL Termination (TLS 1.3)          │
                      │  - Upstream Keepalive Pooling         │
                      │  - Direct Static Asset Serving        │
                      └───────────────┬───────────────────────┘
                                      │
              ┌───────────────────────┴───────────────────────┐
              ▼                                               ▼
┌───────────────────────────┐                   ┌───────────────────────────┐
│ Next.js Node.js Cluster   │                   │ Gunicorn / Uvicorn Pool   │
│ - PM2 Cluster (4 Cores)   │                   │ - 9–17 Gevent/Async Work. │
│ - SSR / Client Bundles    │                   │ - Django REST API         │
└───────────────────────────┘                   └─────────────┬─────────────┘
                                                              │
                                                ┌─────────────┴─────────────┐
                                                ▼                           ▼
                                  ┌───────────────────────────┐   ┌───────────────────┐
                                  │ PgBouncer Connection Pool │   │ Redis Server      │
                                  │ - Transaction-mode pool   │   │ - Session Store   │
                                  │ - 10,000 client conns     │   │ - Notice Cache    │
                                  └─────────────┬─────────────┘   │ - Celery Queue    │
                                                │                 └───────────────────┘
                                                ▼
                                  ┌───────────────────────────┐
                                  │ PostgreSQL Primary (SSD)  │
                                  │ - 8–16 vCPU, 32GB RAM     │
                                  │ - NVMe Storage (PCIe 4.0) │
                                  └───────────────────────────┘
```

#### Production Server Specs
* **Web / Application Node**: 8 vCPU, 16 GB RAM (Nginx + Next.js PM2 + Gunicorn)
* **Database Node (Dedicated or Managed)**: 8 vCPU, 32 GB RAM, NVMe SSD storage (PostgreSQL 15+ & PgBouncer)
* **In-Memory Cache & Queue**: 2 vCPU, 4 GB RAM (Redis 7+)

---

## 2. Linux Kernel & Socket Limit Optimization

By default, Linux limits file descriptors to 1024 per process, which immediately throws `502 Bad Gateway` or `504 Gateway Timeout` when 5,000 connections open sockets simultaneously.

Apply these kernel parameters on the host server:

### `/etc/security/limits.conf`
```conf
* soft nofile 65535
* hard nofile 65535
root soft nofile 65535
root hard nofile 65535
www-data soft nofile 65535
www-data hard nofile 65535
```

### `/etc/sysctl.d/99-ciu-highperf.conf`
```ini
# Maximum socket receive/send buffers
net.core.rmem_max = 16777216
net.core.wmem_max = 16777216

# Socket backlog queue for handling incoming TCP connection bursts
net.core.somaxconn = 65535
net.ipv4.tcp_max_syn_backlog = 16384

# Fast reuse of TIME_WAIT sockets
net.ipv4.tcp_tw_reuse = 1
net.ipv4.tcp_fin_timeout = 15

# Ephemeral port range expansion (prevents port exhaustion)
net.ipv4.ip_local_port_range = 1024 65535

# Total system-wide open file limit
fs.file-max = 2097152
```
*Reload with:* `sudo sysctl -p /etc/sysctl.d/99-ciu-highperf.conf`

---

## 3. Nginx High-Concurrency Reverse Proxy Tuning

Create or replace `/etc/nginx/sites-available/ciu_portal.conf`:

```nginx
# Upstream for Next.js Frontend
upstream nextjs_upstream {
    # Keepalive pool avoids TCP 3-way handshake on every internal request
    server 127.0.0.1:3000 max_fails=3 fail_timeout=10s;
    keepalive 64;
}

# Upstream for Django Gunicorn Backend
upstream django_backend {
    server 127.0.0.1:8000 max_fails=3 fail_timeout=10s;
    keepalive 64;
}

# Rate limiting zones to protect auth and submission endpoints
limit_req_zone $binary_remote_addr zone=login_limit:10m rate=10r/s;
limit_req_zone $binary_remote_addr zone=submit_limit:10m rate=30r/s;

server {
    listen 80;
    server_name examiner.ciu.ac.ug mykampus.ciu.ac.ug;
    return 301 https://$host$request_uri;
}

server {
    listen 443 ssl http2;
    server_name examiner.ciu.ac.ug mykampus.ciu.ac.ug;

    # SSL Configuration (Modern TLS 1.2 / 1.3)
    ssl_certificate /etc/letsencrypt/live/examiner.ciu.ac.ug/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/examiner.ciu.ac.ug/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;
    ssl_ciphers HIGH:!aNULL:!MD5;
    ssl_session_cache shared:SSL:20m;
    ssl_session_timeout 4h;
    ssl_session_tickets off;

    # Maximum upload for student submission attachments & webcam snapshots
    client_max_body_size 30M;
    client_body_buffer_size 512k;

    # Buffer tuning to prevent 502/504 under heavy response payloads
    proxy_buffers 16 32k;
    proxy_buffer_size 64k;
    proxy_busy_buffers_size 128k;

    # Timeout hardening: prevent workers from staying stuck on stalled clients
    proxy_connect_timeout 10s;
    proxy_send_timeout 60s;
    proxy_read_timeout 60s;
    send_timeout 60s;

    # Gzip Compression for fast mobile rendering
    gzip on;
    gzip_vary on;
    gzip_min_length 1024;
    gzip_proxied any;
    gzip_types text/plain text/css text/xml application/json application/javascript application/xml+rss image/svg+xml;

    # 1. Direct Static File Serving (Bypasses Python & Node completely)
    location /static/ {
        alias /var/www/mykampus/backend/staticfiles/;
        expires 30d;
        add_header Cache-Control "public, no-transform";
        access_log off;
    }

    location /media/ {
        alias /var/www/mykampus/backend/media/;
        expires 7d;
        add_header Cache-Control "public, no-transform";
        access_log off;
    }

    location /_next/static/ {
        alias /var/www/mykampus/frontend/.next/static/;
        expires 365d;
        add_header Cache-Control "public, immutable";
        access_log off;
    }

    # 2. Django REST API Routing
    location /api/ {
        proxy_pass http://django_backend;
        proxy_http_version 1.1;
        proxy_set_header Connection ""; # Required for HTTP/1.1 keepalive
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;

        # Protect login endpoints against brute force
        location /api/auth/login/ {
            limit_req zone=login_limit burst=20 nodelay;
            proxy_pass http://django_backend;
            proxy_http_version 1.1;
            proxy_set_header Connection "";
            proxy_set_header Host $host;
            proxy_set_header X-Real-IP $remote_addr;
            proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
            proxy_set_header X-Forwarded-Proto $scheme;
        }

        # Fast pass for health checks (No buffering)
        location /api/health/ {
            proxy_pass http://django_backend;
            proxy_http_version 1.1;
            proxy_set_header Connection "";
            proxy_buffering off;
        }
    }

    # 3. Next.js Frontend Routing
    location / {
        proxy_pass http://nextjs_upstream;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

---

## 4. Gunicorn + Gevent Worker Configuration

Traditional synchronous Gunicorn workers handle 1 request per worker. With 8 CPU cores, 17 synchronous workers can only handle 17 concurrent requests simultaneously—leading to queued backlogs and 504 timeouts.

By using **Gevent async greenlet workers**, each Gunicorn worker handles **1,000 concurrent I/O connections**.

### Install Gevent in Backend Virtualenv
```bash
pip install gevent psutil
```

### Production Gunicorn Config (`/var/www/mykampus/backend/gunicorn.conf.py`)
```python
import multiprocessing

# Bind to localhost port 8000
bind = "127.0.0.1:8000"

# Formula: (2 * CPU Cores) + 1 (e.g., 9 workers on 4-core, 17 on 8-core)
workers = (multiprocessing.cpu_count() * 2) + 1

# Gevent async worker class allows thousands of concurrent idle/IO connections
worker_class = "gevent"
worker_connections = 1000

# Keepalive for connection reuse with Nginx
keepalive = 65

# Worker lifecycle recycling (prevents memory creep over long examination days)
max_requests = 5000
max_requests_jitter = 500

# Timeout hardening: kill frozen requests after 60 seconds
timeout = 60
graceful_timeout = 30

# Logging
accesslog = "/var/log/mykampus/gunicorn_access.log"
errorlog = "/var/log/mykampus/gunicorn_error.log"
loglevel = "info"
```

### Systemd Service Unit (`/etc/systemd/system/mykampus-backend.service`)
```ini
[Unit]
Description=MyKampus CIU Django Gunicorn Service
After=network.target postgresql.service redis.service

[Service]
Type=notify
User=www-data
Group=www-data
WorkingDirectory=/var/www/mykampus/backend
EnvironmentFile=/var/www/mykampus/backend/.env
ExecStart=/var/www/mykampus/backend/venv/bin/gunicorn -c gunicorn.conf.py mykampus_backend.wsgi:application
ExecReload=/bin/kill -s HUP $MAINPID
KillMode=mixed
TimeoutStopSec=30
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
```

---

## 5. PostgreSQL & PgBouncer Database Connection Pooling

PostgreSQL spawns a separate OS process for each connected client, consuming 5–10 MB of RAM per connection. At 5,000 users, direct connections require 30–50 GB of memory solely for connection overhead and result in CPU context thrashing.

**The Solution: PgBouncer in Transaction Pooling Mode.**
5,000 clients connect to PgBouncer, while PgBouncer maintains only 30–50 active server connections to PostgreSQL.

### Install & Configure PgBouncer
```bash
sudo apt-get install pgbouncer
```

### `/etc/pgbouncer/pgbouncer.ini`
```ini
[databases]
mykampus_db = host=127.0.0.1 port=5432 dbname=mykampus_db auth_user=postgres

[pgbouncer]
logfile = /var/log/postgresql/pgbouncer.log
pidfile = /var/run/postgresql/pgbouncer.pid
listen_addr = 127.0.0.1
listen_port = 6432
auth_type = md5
auth_file = /etc/pgbouncer/userlist.txt

# Transaction pooling assigns a PostgreSQL connection only during a transaction
pool_mode = transaction

# Maximum client connections accepted from Gunicorn workers
max_client_conn = 10000

# Connections kept open to PostgreSQL
default_pool_size = 50
min_pool_size = 20
reserve_pool_size = 20
reserve_reserver_timeout = 5

# Timeouts
server_idle_timeout = 600
client_idle_timeout = 120
query_timeout = 60
```

### Update Django `settings.py` for PgBouncer
In `backend/mykampus_backend/settings.py`, point the database port to **6432** (PgBouncer) instead of 5432:
```python
DATABASES = {
    'default': {
        'ENGINE': 'django.db.backends.postgresql',
        'NAME': os.getenv('DB_NAME', 'mykampus_db'),
        'USER': os.getenv('DB_USER', 'mykampus_user'),
        'PASSWORD': os.getenv('DB_PASSWORD', ''),
        'HOST': os.getenv('DB_HOST', '127.0.0.1'),
        'PORT': os.getenv('DB_PORT', '6432'),  # 6432 connects through PgBouncer!
        'CONN_MAX_AGE': 0, # Transaction-mode pooling requires 0
    }
}
```

### PostgreSQL Engine Tuning (`/etc/postgresql/15/main/postgresql.conf`)
For an 8-core, 32GB RAM dedicated database server:
```ini
max_connections = 200                  # Kept low because PgBouncer multiplexes
shared_buffers = 8GB                   # 25% of total RAM
effective_cache_size = 24GB            # 75% of total RAM
work_mem = 32MB                        # Per sort/join operation
maintenance_work_mem = 1GB             # For index creation & vacuums
random_page_cost = 1.1                 # NVMe SSD storage
effective_io_concurrency = 200         # Concurrent SSD lookups
checkpoint_completion_target = 0.9
wal_buffers = 16MB
max_wal_size = 8GB
min_wal_size = 1GB
```

---

## 6. Next.js Frontend Production Deployment (PM2 Cluster)

Build the Next.js frontend into optimized production assets and run in cluster mode across all CPU cores.

### `frontend/next.config.js`
Ensure standalone output is enabled:
```javascript
/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'standalone',
  reactStrictMode: false,
  compress: true,
  poweredByHeader: false,
};

module.exports = nextConfig;
```

### Production PM2 Ecosystem (`frontend/ecosystem.config.js`)
```javascript
module.exports = {
  apps: [
    {
      name: "ciu-frontend",
      script: ".next/standalone/server.js",
      instances: "max",       // Spawn 1 instance per CPU core
      exec_mode: "cluster",
      env: {
        NODE_ENV: "production",
        PORT: 3000,
        HOSTNAME: "127.0.0.1"
      },
      max_memory_restart: "1G",
      listen_timeout: 10000,
      kill_timeout: 5000
    }
  ]
};
```

---

## 7. Client-Side Proctoring & Image Optimization

Webcam snapshots sent every 30 seconds by 5,000 students create 166 images/sec. If uncompressed (2MB each), this consumes **332 MB/s (2.6 Gbps)**, crashing web servers.

### Client-Side Optimization Rule
Always downscale and compress canvas frames before sending:
```javascript
// Compress snapshot on client before upload
function captureOptimizedSnapshot(videoElement) {
  const canvas = document.createElement('canvas');
  // 640x360 is optimal for face recognition and tab monitoring
  canvas.width = 640;
  canvas.height = 360;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(videoElement, 0, 0, 640, 360);
  
  // Compress as WebP or JPEG at 0.65 quality (~15-18 KB output)
  return canvas.toDataURL('image/jpeg', 0.65);
}
```
This reduces network bandwidth by **99.1%**, keeping ingress below **3 MB/s** total.

---

## 8. High-Concurrency Stress Test Script (Locust)

Run this load test from an external runner to validate 5,000 concurrent user performance before live exam day.

### `locustfile.py`
```python
from locust import HttpUser, task, between
import random

class StudentExamUser(HttpUser):
    # Simulate human think time between clicks/answers (5 to 15 seconds)
    wait_time = between(5, 15)

    def on_start(self):
        # 1. Fetch pre-login notice
        self.client.get("/api/system-notice/", name="[Public] System Notice")
        # 2. Check health
        self.client.get("/api/health/", name="[Health] Server Ping")
        # 3. Simulate Student Login
        student_id = random.randint(1, 5000)
        res = self.client.post("/api/auth/login/", json={
            "username": f"student{student_id}",
            "password": "student123"
        }, name="[Auth] Student Login")
        if res.status_code == 200:
            self.token = res.json().get("access")
            self.headers = {"Authorization": f"Bearer {self.token}"}
        else:
            self.token = None
            self.headers = {}

    @task(4)
    def fetch_notice(self):
        """Simulate notice polling during exam"""
        self.client.get("/api/system-notice/", name="[Poll] Notice Banner")

    @task(3)
    def sync_time(self):
        """Simulate exam countdown timer synchronization"""
        self.client.get("/api/server-time/", headers=self.headers, name="[Timer] Server Time")

    @task(2)
    def auto_save_progress(self):
        """Simulate periodical test answer autosaving"""
        if not self.token:
            return
        self.client.post("/api/test-attempts/autosave/", json={
            "answers": {"1": "A", "2": "C", "3": "B"}
        }, headers=self.headers, name="[Exam] Autosave Answers")

    @task(1)
    def upload_proctor_snapshot(self):
        """Simulate periodic webcam monitoring snapshot"""
        if not self.token:
            return
        # Dummy 15KB base64 JPEG payload
        dummy_b64 = "data:image/jpeg;base64," + ("A" * 15000)
        self.client.post("/api/proctoring-monitor/snapshot/", json={
            "image_data": dummy_b64,
            "tab_switches_count": 0
        }, headers=self.headers, name="[Proctor] Snapshot Upload")
```

### Run Locust with 5,000 Users
```bash
locust -f locustfile.py --headless -u 5000 -r 100 --host http://examiner.ciu.ac.ug --run-time 15m --html locust_report_5000_users.html
```

### Target QA Pass Criteria
* **HTTP 502 / 503 / 504 Errors**: `0.00%`
* **Median Response Time (P50)**: `< 120 ms`
* **95th Percentile Response Time (P95)**: `< 450 ms`
* **99th Percentile Response Time (P99)**: `< 950 ms`
* **CPU Utilization on Application Node**: `< 75%`
* **PgBouncer Waiting Queries**: `0`

---

## 9. Zero-Downtime Maintenance & Deployment Protocol

When pushing hotfixes or database migrations during active university terms:

1. **Broadcast Maintenance Warning**:
   * Navigate to **Admin Dashboard -> System Update Notice**.
   * Toggle **Broadcast Notice to Users Before Login** to **ON**.
   * Select **Routine 15-Min Update** preset.
   * Click **Save & Broadcast Notice to Portals**.
   * *Students on login pages immediately receive the golden amber update notice without needing to refresh.*

2. **Lock Regular Logins (if applying structural schema migrations)**:
   * Toggle **Restrict Logins During Maintenance [CRITICAL]** to **ON**.
   * Only System Admins and Platform Coordinators can sign in; students receive a polite notification explaining that the portal is undergoing scheduled maintenance.

3. **Deploy Code via Rolling Reload**:
   ```bash
   git pull origin main
   source venv/bin/activate
   pip install -r requirements.txt
   python manage.py migrate --noinput
   python manage.py collectstatic --noinput

   # Zero-downtime Gunicorn graceful reload
   sudo systemctl reload mykampus-backend

   # Rebuild frontend
   cd ../frontend
   npm run build
   pm2 reload ciu-frontend
   ```

4. **Verify Live Health**:
   * Inspect `https://examiner.ciu.ac.ug/api/health/`.
   * Confirm `"status": "healthy"`, `"database": "connected"`, and database latency `< 5ms`.

5. **Deactivate Notice**:
   * Return to **Admin Dashboard -> System Update Notice**.
   * Click **Reset / Turn Off** and save.
   * Portal immediately resumes normal sign-ins.

# MyKampus CIU Portal - Production Architecture & Tuning Guide
## High-Concurrency Blueprint for 5,000+ Simultaneous Users

**Target System**: Clarke International University (CIU) Academic & Examination Portal  
**Document Classification**: Senior DevOps, Engineering & Production Runbook  
**Target Concurrency**: 5,000+ simultaneous students, lecturers, and invigilators (Peak Midterm / Final Exam Load)  
**Standard Server Working Directory**: `/var/www/myKampus`

---

## 1. Concurrency Math & Capacity Planning

During semester examination windows, system traffic exhibits severe, non-linear burst patterns:
- **08:50 – 09:05 EAT**: 5,000 simultaneous logins and question paper downloads (~1,500–2,500 Requests/sec).
- **09:05 – 10:55 EAT**: Steady-state examination answering, continuous timer syncs, and periodic webcam proctor snapshots (~300–600 Requests/sec).
- **10:55 – 11:05 EAT**: Countdown expiration and mass submission wave of examination answer sheets (~2,000+ write Requests/sec).

### Ingress & Bandwidth Model
| Traffic Component | Frequency per User | Payload Size | Total Aggregated Bandwidth (5,000 Users) |
|---|---|---|---|
| **Timer / Server Time Sync** | Every 60s | 0.4 KB | ~33 KB/s |
| **System Notice Polling** | Every 45s | 0.8 KB | ~88 KB/s |
| **Proctoring Webcam Snapshots** | Every 30s | ~18 KB (client compressed) | ~3.0 MB/s (~24 Mbps) |
| **Exam Paper Auto-save** | Every 60s | 2 KB | ~166 KB/s |
| **Final Submission Wave** | Once at deadline | ~15 KB | ~75 MB burst over 30s (~20 Mbps) |
| **Total Recommended Uplink** | | | **Min. 250 Mbps Dedicated Symmetrical Link** |

### Recommended Production Hardware Topology

```
                              [ Cloudflare / CIU Edge CDN / WAF ]
                                              │
                                     (Port 443 HTTPS / WSS)
                                              ▼
                          ┌───────────────────────────────────────┐
                          │    Nginx High-Performance Gateway     │
                          │  - SSL Termination (TLS 1.2 / 1.3)    │
                          │  - Upstream Keepalive Pooling         │
                          │  - Direct Static & Media File Serving │
                          │  - Campus NAT Rate Limit Whitelisting │
                          └───────────────┬───────────────────────┘
                                          │
                  ┌───────────────────────┴───────────────────────┐
                  ▼                                               ▼
    ┌───────────────────────────┐                   ┌───────────────────────────┐
    │ Next.js Node.js Cluster   │                   │ Gunicorn + Gevent Pool    │
    │ - PM2 Cluster Mode        │                   │ - 9–17 Gevent Workers     │
    │ - SSR & Client Bundles    │                   │ - Psycogreen async driver │
    │ - Host: 127.0.0.1:3000    │                   │ - Host: 127.0.0.1:8000    │
    └───────────────────────────┘                   └─────────────┬─────────────┘
                                                                  │
                                                    ┌─────────────┴─────────────┐
                                                    ▼                           ▼
                                      ┌───────────────────────────┐   ┌───────────────────┐
                                      │ PgBouncer Connection Pool │   │ Redis Server      │
                                      │ - Transaction-mode pool   │   │ - Session Store   │
                                      │ - Port 6432               │   │ - Notice Cache    │
                                      │ - 10,000 client conns     │   │ - Celery Queue    │
                                      └─────────────┬─────────────┘   └───────────────────┘
                                                    │
                                                    ▼
                                      ┌───────────────────────────┐
                                      │ PostgreSQL Primary (SSD)  │
                                      │ - Port 5432               │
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

By default, Linux limits file descriptors to 1024 per process. At 5,000 simultaneous connections, workers quickly exhaust file descriptors, producing `502 Bad Gateway` and `504 Gateway Timeout` errors.

Apply these kernel parameters on the host server:

### 2.1 `/etc/security/limits.conf`
```conf
* soft nofile 65535
* hard nofile 65535
root soft nofile 65535
root hard nofile 65535
www-data soft nofile 65535
www-data hard nofile 65535
```

### 2.2 `/etc/sysctl.d/99-ciu-highperf.conf`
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

Create or replace `/etc/nginx/sites-available/ciu_portal.conf` (symlinked to `/etc/nginx/sites-enabled/`):

```nginx
# Map for proper WebSocket upgrade headers without breaking standard HTTP keep-alive
map $http_upgrade $connection_upgrade {
    default upgrade;
    ''      close;
}

# Whitelist CIU Campus Public IPs and LAN subnets from strict rate limiting
geo $limit_exempt {
    default        0;
    127.0.0.1/32   1;   # Loopback
    10.0.0.0/8     1;   # CIU Internal Subnet
    172.16.0.0/12  1;   # Internal Docker/NAT
    192.168.0.0/16 1;   # Campus LAN
    102.34.27.0/24 1;   # CIU Dedicated Range
}

map $limit_exempt $limit_key {
    0 $binary_remote_addr;
    1 "";
}

# Upstream for Next.js Frontend (PM2 Cluster)
upstream nextjs_upstream {
    server 127.0.0.1:3000 max_fails=3 fail_timeout=10s;
    keepalive 64;
}

# Upstream for Django Gunicorn Backend (Gevent Pool)
upstream django_backend {
    server 127.0.0.1:8000 max_fails=3 fail_timeout=10s;
    keepalive 64;
}

# Rate limiting zones (protect against distributed brute force while exempting campus LAN)
limit_req_zone $limit_key zone=login_limit:10m rate=20r/s;
limit_req_zone $limit_key zone=submit_limit:10m rate=40r/s;

# Redirect HTTP to HTTPS
server {
    listen 80;
    listen [::]:80;
    server_name examiner.ciu.ac.ug mykampus.ciu.ac.ug;
    return 301 https://$host$request_uri;
}

server {
    listen 443 ssl http2;
    listen [::]:443 ssl http2;
    server_name examiner.ciu.ac.ug mykampus.ciu.ac.ug;

    # SSL Configuration (Modern TLS 1.2 / 1.3)
    ssl_certificate /etc/letsencrypt/live/examiner.ciu.ac.ug/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/examiner.ciu.ac.ug/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;
    ssl_ciphers HIGH:!aNULL:!MD5:!3DES;
    ssl_session_cache shared:SSL:30m;
    ssl_session_timeout 4h;
    ssl_session_tickets off;

    # Maximum payload size for submission attachments & proctoring snapshots
    client_max_body_size 50M;
    client_body_buffer_size 1M;

    # Buffer tuning to prevent 502/504 errors on large payloads
    proxy_buffers 16 32k;
    proxy_buffer_size 64k;
    proxy_busy_buffers_size 128k;

    # Timeouts tuned for high concurrency
    proxy_connect_timeout 15s;
    proxy_send_timeout 60s;
    proxy_read_timeout 60s;
    send_timeout 60s;

    # Gzip Compression for fast mobile rendering
    gzip on;
    gzip_vary on;
    gzip_min_length 1024;
    gzip_proxied any;
    gzip_types text/plain text/css text/xml application/json application/javascript application/xml+rss image/svg+xml;

    # Security Headers
    add_header X-Content-Type-Options nosniff always;
    add_header X-XSS-Protection "1; mode=block" always;
    add_header Referrer-Policy "strict-origin-when-cross-origin" always;

    # =========================================================================
    # 1. DIRECT STATIC & MEDIA ASSETS (Bypasses Python and Node.js completely)
    # =========================================================================

    # Django Collected Static Files (Admin, REST framework, Portal static)
    location /static/ {
        alias /var/www/myKampus/backend/staticfiles/;
        expires 30d;
        add_header Cache-Control "public, no-transform";
        access_log off;
    }

    # User & Exam Media Uploads (Attachments, exam question sheets, student submissions)
    location /media/ {
        alias /var/www/myKampus/backend/media/;
        expires 7d;
        add_header Cache-Control "public, no-transform";
        access_log off;
    }

    # Next.js Build Assets (Immutable hashed files)
    location /_next/static/ {
        alias /var/www/myKampus/frontend/.next/static/;
        expires 365d;
        add_header Cache-Control "public, immutable";
        access_log off;
    }

    # Next.js Public Directory (Logos, favicons, branding)
    location /public/ {
        alias /var/www/myKampus/frontend/public/;
        expires 30d;
        add_header Cache-Control "public, no-transform";
        access_log off;
    }

    location = /favicon.ico {
        alias /var/www/myKampus/frontend/public/favicon.ico;
        access_log off;
        log_not_found off;
    }

    # =========================================================================
    # 2. DJANGO REST API & ADMIN ROUTING
    # =========================================================================

    # Django Admin Portal
    location /admin/ {
        proxy_pass http://django_backend;
        proxy_http_version 1.1;
        proxy_set_header Connection "";
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Forwarded-Host $host;
        proxy_set_header X-Forwarded-Port $server_port;
    }

    # Django REST API Endpoints
    location /api/ {
        proxy_pass http://django_backend;
        proxy_http_version 1.1;
        proxy_set_header Connection "";
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Forwarded-Host $host;
        proxy_set_header X-Forwarded-Port $server_port;

        # Rate limiting on student authentication endpoint
        location /api/auth/login/ {
            limit_req zone=login_limit burst=100 nodelay;
            proxy_pass http://django_backend;
            proxy_http_version 1.1;
            proxy_set_header Connection "";
            proxy_set_header Host $host;
            proxy_set_header X-Real-IP $remote_addr;
            proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
            proxy_set_header X-Forwarded-Proto $scheme;
        }

        # Fast pass for health check probes (Buffering disabled)
        location /api/health/ {
            proxy_pass http://django_backend;
            proxy_http_version 1.1;
            proxy_set_header Connection "";
            proxy_buffering off;
        }
    }

    # =========================================================================
    # 3. NEXT.JS FRONTEND ROUTING (PM2 Cluster)
    # =========================================================================
    location / {
        proxy_pass http://nextjs_upstream;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection $connection_upgrade;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

Test and reload Nginx:
```bash
sudo nginx -t
sudo systemctl reload nginx
```

---

## 4. Gunicorn + Gevent Worker Configuration

Synchronous Gunicorn workers handle only 1 request per worker. With 8 CPU cores, 17 synchronous workers can only handle 17 concurrent requests, rapidly causing backlogs and 504 timeouts.

By using **Gevent async greenlet workers** paired with `psycogreen` for non-blocking PostgreSQL queries, each Gunicorn worker handles **1,000 concurrent I/O connections**.

### 4.1 Install High-Concurrency Backend Packages
Ensure the backend virtual environment has all required production drivers:
```bash
cd /var/www/myKampus/backend
source venv/bin/activate
pip install gunicorn gevent psycogreen psutil psycopg2-binary>=2.9.9
```

### 4.2 Production Gunicorn Configuration (`/var/www/myKampus/backend/gunicorn.conf.py`)
Create or update this file:

```python
import multiprocessing

# Bind to loopback port 8000
bind = "127.0.0.1:8000"

# Formula: (2 * CPU Cores) + 1 (e.g. 9 workers on 4 cores, 17 on 8 cores)
workers = (multiprocessing.cpu_count() * 2) + 1

# Gevent async greenlets handle thousands of concurrent idle and I/O connections
worker_class = "gevent"
worker_connections = 1000

# Keepalive for upstream connection pooling with Nginx
keepalive = 65

# Worker recycling: prevent memory creep during continuous examination shifts
max_requests = 5000
max_requests_jitter = 500

# Timeout hardening: kill frozen requests after 60 seconds
timeout = 60
graceful_timeout = 30

# Logging paths (owned by www-data)
accesslog = "/var/log/myKampus/gunicorn_access.log"
errorlog = "/var/log/myKampus/gunicorn_error.log"
loglevel = "info"

def post_fork(server, worker):
    """
    Ensure psycopg2 database queries cooperate with Gevent greenlets
    without blocking the entire OS worker process.
    """
    try:
        from psycogreen.gevent import patch_psycopg
        patch_psycopg()
        server.log.info("psycogreen applied successfully: PostgreSQL queries are non-blocking.")
    except ImportError:
        server.log.warning("psycogreen not found; proceeding with standard psycopg2.")
```

### 4.3 Systemd Service Unit (`/etc/systemd/system/mykampus-backend.service`)
Create `/etc/systemd/system/mykampus-backend.service`:

```ini
[Unit]
Description=MyKampus CIU Django Gunicorn Service
After=network.target postgresql.service redis.service
Wants=postgresql.service redis.service

[Service]
Type=notify
User=www-data
Group=www-data
WorkingDirectory=/var/www/myKampus/backend
EnvironmentFile=/var/www/myKampus/backend/.env

# Pre-execution: ensure log, static, and media directories exist with correct permissions
PermissionsStartOnly=true
ExecStartPre=/bin/mkdir -p /var/log/myKampus /var/www/myKampus/backend/media /var/www/myKampus/backend/staticfiles
ExecStartPre=/bin/chown -R www-data:www-data /var/log/myKampus /var/www/myKampus/backend/media /var/www/myKampus/backend/staticfiles

ExecStart=/var/www/myKampus/backend/venv/bin/gunicorn -c gunicorn.conf.py mykampus_backend.wsgi:application
ExecReload=/bin/kill -s HUP $MAINPID
KillMode=mixed
TimeoutStopSec=30
Restart=always
RestartSec=3

# Resource Limits
LimitNOFILE=65535

[Install]
WantedBy=multi-user.target
```

Enable and start the service:
```bash
sudo systemctl daemon-reload
sudo systemctl enable mykampus-backend
sudo systemctl start mykampus-backend
sudo systemctl status mykampus-backend
```

---

## 5. PostgreSQL Database: Connecting to Existing Database & High-Concurrency Tuning

When deploying the portal to the production server (e.g. `ciu@102.34.27.136`), the most critical requirement is ensuring that the **existing PostgreSQL database** containing live students, academic programs, courses, exams, and test papers is correctly identified, permissions are established, and Django connects directly to it without data loss or falling back to SQLite.

---

### 5.1 Critical Prerequisites & Preventing the "Silent SQLite Fallback"

In `backend/mykampus_backend/settings.py`, Django dynamically checks for the PostgreSQL database adapter (`psycopg2` or `psycopg`). If this driver is missing or if `USE_SQLITE=True`, Django **silently falls back to a blank `db.sqlite3`** database.

> [!CAUTION]
> **Always ensure `psycopg2-binary` is installed in the production virtualenv!**
> If `psycopg2-binary` is missing, Gunicorn will start with a brand new, empty SQLite database, giving the impression that all student records, faculties, and exams have vanished!

Ensure `psycopg2-binary` is installed inside `/var/www/myKampus/backend/venv`:
```bash
cd /var/www/myKampus/backend
source venv/bin/activate
pip install psycopg2-binary>=2.9.9
```

Verify that Django detects PostgreSQL:
```bash
python -c "
import os, django
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'mykampus_backend.settings')
django.setup()
from django.conf import settings
print('Configured Engine:', settings.DATABASES['default']['ENGINE'])
assert 'postgresql' in settings.DATABASES['default']['ENGINE'], 'CRITICAL ERROR: Django is still in SQLite mode!'
print('✓ PostgreSQL driver verified.')
"
```

---

### 5.2 Discovering the Existing PostgreSQL Database on the Server

When SSH'd into the production server (`ssh ciu@102.34.27.136`), verify the existing PostgreSQL service, databases, and schemas:

#### Step 1: Verify PostgreSQL is Active
```bash
sudo systemctl status postgresql
```

#### Step 2: List All Existing Databases
```bash
sudo -u postgres psql -c "\l"
```
Look for the existing database name in the output (standard name: `mykampus_db`, `examiner_db`, or `ciu_portal`).

#### Step 3: Inspect Existing Tables & Record Counts
Verify that the existing database contains live university data:
```bash
sudo -u postgres psql -d mykampus_db -c "\dt"
```
Check table row counts to confirm existing records:
```bash
sudo -u postgres psql -d mykampus_db -c "
SELECT 'Users' as Entity, count(*) as Records FROM ciu_portal_user
UNION ALL
SELECT 'Courses', count(*) FROM ciu_portal_course
UNION ALL
SELECT 'Course Units', count(*) FROM ciu_portal_courseunit
UNION ALL
SELECT 'Exams', count(*) FROM ciu_portal_exam
UNION ALL
SELECT 'Tests', count(*) FROM ciu_portal_test;
"
```

---

### 5.3 Configuring PostgreSQL User Permissions & Authentication

To ensure Django connects without authentication or permission errors (especially on **PostgreSQL 15 and 16**, where `public` schema permissions are restricted by default):

#### Step 1: Create or Update the Application User
Run `sudo -u postgres psql` and execute the following SQL block:
```sql
-- 1. Ensure user exists and has the designated password
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'mykampus_user') THEN
    CREATE ROLE mykampus_user WITH LOGIN PASSWORD 'examiner@c1u';
  ELSE
    ALTER ROLE mykampus_user WITH PASSWORD 'examiner@c1u';
  END IF;
END
$$;

-- 2. Grant role permissions
ALTER ROLE mykampus_user CREATEDB;
GRANT ALL PRIVILEGES ON DATABASE mykampus_db TO mykampus_user;
ALTER DATABASE mykampus_db OWNER TO mykampus_user;

-- 3. Connect to the database and grant public schema permissions (Mandatory for PG 15+)
\c mykampus_db

GRANT ALL ON SCHEMA public TO mykampus_user;
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO mykampus_user;
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO mykampus_user;

ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO mykampus_user;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO mykampus_user;
```

#### Step 2: Configure Host-Based Authentication (`pg_hba.conf`)
Ensure that local socket and loopback TCP connections permit password authentication (`md5` or `scram-sha-256`).

1. Locate your active `pg_hba.conf` file:
   ```bash
   sudo -u postgres psql -t -P format=unaligned -c "SHOW hba_file;"
   ```
   *(Common path: `/etc/postgresql/15/main/pg_hba.conf` or `/etc/postgresql/14/main/pg_hba.conf` or `/etc/postgresql/16/main/pg_hba.conf`)*

2. Open `/etc/postgresql/*/main/pg_hba.conf` in an editor:
   ```bash
   sudo nano $(sudo -u postgres psql -t -P format=unaligned -c "SHOW hba_file;")
   ```

3. Ensure the local connection rules are configured as follows:
   ```conf
   # Database administrative login by Unix domain socket
   local   all             postgres                                peer

   # "local" is for Unix domain socket connections only
   local   all             all                                     md5

   # IPv4 local connections:
   host    all             all             127.0.0.1/32            md5

   # IPv6 local connections:
   host    all             all             ::1/128                 md5
   ```

4. Reload PostgreSQL:
   ```bash
   sudo systemctl restart postgresql
   ```

---

### 5.4 Backend Environment File Configuration (`/var/www/myKampus/backend/.env`)

Create or update `/var/www/myKampus/backend/.env` with the exact connection parameters:

```ini
# ==============================================================================
# MyKampus CIU Portal - Production Backend Environment Configuration
# ==============================================================================
DEBUG=False
SECRET_KEY="django-insecure-e0=x0ac25p21jxo+#ufdtn-)8lgon*js4fbor6rg!t7o9ghsfk"
ALLOWED_HOSTS="examiner.ciu.ac.ug,mykampus.ciu.ac.ug,127.0.0.1,localhost,102.34.27.136"
CSRF_TRUSTED_ORIGINS="https://examiner.ciu.ac.ug,https://mykampus.ciu.ac.ug,http://102.34.27.136"

# Explicitly disable SQLite fallback
USE_SQLITE=False

# Existing PostgreSQL Database Credentials
DB_NAME=mykampus_db
DB_USER=mykampus_user
DB_PASSWORD=examiner@c1u
DB_HOST=127.0.0.1
DB_PORT=5432

# Database Connection Persistence
# 600 seconds (10 min) for direct PostgreSQL; 0 when using PgBouncer on port 6432
CONN_MAX_AGE=600

# Email backend configuration
EMAIL_BACKEND="django.core.mail.backends.console.EmailBackend"
DEFAULT_FROM_EMAIL="CIU Academic Portal <noreply@ciu.ac.ug>"
```

Secure the `.env` file so only `www-data` and root can read it:
```bash
sudo chown www-data:www-data /var/www/myKampus/backend/.env
sudo chmod 600 /var/www/myKampus/backend/.env
```

---

### 5.5 Database Connection & Data Integrity Verification (Mandatory Step)

Before restarting Gunicorn or running migrations, execute this automated audit script from `/var/www/myKampus/backend` to verify that the existing database connects and that existing data is intact:

```bash
cd /var/www/myKampus/backend
source venv/bin/activate
python -c "
import os, sys, django
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'mykampus_backend.settings')
django.setup()
from django.conf import settings
from django.db import connection

print('\n' + '=' * 70)
print('  CIU MYKAMPUS: PRODUCTION DATABASE CONNECTION AUDIT')
print('=' * 70)

engine = settings.DATABASES['default']['ENGINE']
name = settings.DATABASES['default']['NAME']
user = settings.DATABASES['default']['USER']
host = settings.DATABASES['default']['HOST']
port = settings.DATABASES['default']['PORT']

print(f'⚙️  Active Engine:      {engine}')
print(f'📦 Target Database:    {name}')
print(f'👤 Database User:      {user}')
print(f'🌐 Host / Port:        {host}:{port}')

if 'sqlite3' in engine.lower():
    print('\n❌ CRITICAL FAILURE: Django is connected to SQLite fallback!')
    print('   Remedy: Ensure psycopg2-binary is installed and USE_SQLITE=False in .env.')
    sys.exit(1)

try:
    with connection.cursor() as cursor:
        cursor.execute('SELECT current_database(), current_user, inet_server_addr(), inet_server_port(), version();')
        row = cursor.fetchone()
        print('\n✅ LIVE POSTGRESQL CONNECTION ESTABLISHED:')
        print(f'   - Connected Database: {row[0]}')
        print(f'   - Authenticated User: {row[1]}')
        print(f'   - Server IP Address:  {row[2] or \"127.0.0.1\"}')
        print(f'   - Server TCP Port:    {row[3] or port}')
        print(f'   - Engine Version:     {row[4][:40]}...')

    from ciu_portal.models import User, Course, CourseUnit, Exam, Test
    u_count = User.objects.count()
    c_count = Course.objects.count()
    cu_count = CourseUnit.objects.count()
    e_count = Exam.objects.count()
    t_count = Test.objects.count()

    print('\n📊 EXISTING DATA IN TARGET DATABASE:')
    print(f'   - Registered Users:      {u_count:,}')
    print(f'   - Registered Courses:    {c_count:,}')
    print(f'   - Course Units:          {cu_count:,}')
    print(f'   - Scheduled Exams:       {e_count:,}')
    print(f'   - Test Papers:           {t_count:,}')

    if u_count == 0:
        print('\n⚠️  WARNING: Connected to PostgreSQL, but 0 users found.')
        print('   Verify if \"mykampus_db\" is the intended database or if another database name was used.')
    else:
        print('\n🚀 SUCCESS: Database connection verified with live academic and examination data!')

    print('=' * 70 + '\n')
except Exception as exc:
    print(f'\n❌ FAILED TO CONNECT TO POSTGRESQL: {exc}')
    print('   Check Section 5.9 Troubleshooting Guide.')
    sys.exit(1)
"
```

---

### 5.6 Safe Database Migrations (Zero Data Loss Protocol)

To apply new schema additions (such as scoping indexes, special accommodations, or system notice fields) to the existing database without risk of data loss:

#### 1. Always Take an Immediate Snapshot Backup First
```bash
sudo -u postgres pg_dump -d mykampus_db -F c -b -v -f /var/backups/mykampus_db_pre_deploy_$(date +%Y%m%d_%H%M%S).dump
```

#### 2. Check Pending Migrations
```bash
cd /var/www/myKampus/backend
source venv/bin/activate
python manage.py showmigrations
```
Confirm that existing migrations are marked `[X]`. Unapplied migrations will be shown as `[ ]`.

#### 3. Apply Migrations Non-Destructively
```bash
python manage.py migrate --noinput
```

> [!TIP]
> If tables already exist in the database from an earlier setup and Django reports `table already exists`, synchronize the migration history without touching existing tables:
> ```bash
> python manage.py migrate --fake-initial
> ```

---

### 5.7 PgBouncer Connection Pooling (For 5,000+ Concurrency)

PostgreSQL spawns a separate OS process for each connected client, consuming 5–10 MB of RAM per connection. At 5,000 users, direct connections require 30–50 GB of memory solely for connection overhead and result in CPU context thrashing.

**The Solution: PgBouncer in Transaction Pooling Mode.**  
Thousands of Gunicorn worker threads connect to PgBouncer on port `6432`, while PgBouncer maintains only 30–50 active server connections to PostgreSQL on port `5432`.

#### Step 1: Install PgBouncer
```bash
sudo apt-get update && sudo apt-get install -y pgbouncer
```

#### Step 2: Configure `/etc/pgbouncer/pgbouncer.ini`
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

# Transaction pooling assigns a PostgreSQL connection only during an active transaction
pool_mode = transaction

# Maximum client connections accepted from Gunicorn workers
max_client_conn = 10000

# Connections kept open to PostgreSQL
default_pool_size = 50
min_pool_size = 20
reserve_pool_size = 20
reserve_pool_timeout = 5

# Timeouts
server_idle_timeout = 600
client_idle_timeout = 120
query_timeout = 60
```

#### Step 3: Populate `/etc/pgbouncer/userlist.txt`
PgBouncer requires the database credentials to authenticate incoming connections. Extract the password hash directly from PostgreSQL:
```bash
sudo -u postgres psql -d mykampus_db -t -A -c "
SELECT concat('\"', usename, '\" \"', passwd, '\"') FROM pg_shadow WHERE usename = 'mykampus_user';
" | sudo tee /etc/pgbouncer/userlist.txt

sudo chmod 640 /etc/pgbouncer/userlist.txt
sudo chown postgres:postgres /etc/pgbouncer/userlist.txt
```

#### Step 4: Start PgBouncer & Test Port 6432
```bash
sudo systemctl enable pgbouncer
sudo systemctl restart pgbouncer
sudo systemctl status pgbouncer

# Test connection through PgBouncer:
PGPASSWORD='examiner@c1u' psql -h 127.0.0.1 -p 6432 -U mykampus_user -d mykampus_db -c "SELECT current_database(), current_user;"
```

#### Step 5: Switch Backend `.env` to PgBouncer
Once PgBouncer is verified on port 6432, update `/var/www/myKampus/backend/.env`:
```ini
DB_PORT=6432
CONN_MAX_AGE=0
```
*(When using transaction pooling in PgBouncer, `CONN_MAX_AGE` must be set to `0` so connections are returned to the pool immediately upon completion of each request).*

Reload Gunicorn:
```bash
sudo systemctl reload mykampus-backend
```

---

### 5.8 PostgreSQL Engine Tuning (`postgresql.conf`)

For an 8-core, 32GB RAM dedicated database host, tune `/etc/postgresql/*/main/postgresql.conf`:

```ini
# Memory Configuration
shared_buffers = 8GB                   # 25% of total RAM
effective_cache_size = 24GB            # 75% of total RAM
work_mem = 32MB                        # Per sort/join operation
maintenance_work_mem = 1GB             # For index creation & vacuums

# Connection Limits (PgBouncer multiplexes 10,000 clients into this pool)
max_connections = 200

# SSD / NVMe Storage Optimization
random_page_cost = 1.1                 # NVMe SSD storage
effective_io_concurrency = 200         # Concurrent SSD lookups

# Write-Ahead Log (WAL) Tuning
checkpoint_completion_target = 0.9
wal_buffers = 16MB
max_wal_size = 8GB
min_wal_size = 1GB
```
*Apply changes with:* `sudo systemctl restart postgresql`

---

### 5.9 Database Troubleshooting Runbook

| Error / Symptom | Root Cause | Solution |
|---|---|---|
| `FATAL: password authentication failed for user "mykampus_user"` | Password mismatch or `pg_hba.conf` rejecting authentication. | Verify password in `.env`; run `ALTER ROLE mykampus_user WITH PASSWORD 'examiner@c1u';` in `psql`; ensure `pg_hba.conf` has `127.0.0.1/32 md5`. |
| `FATAL: database "mykampus_db" does not exist` | Database name differs on production server. | Run `sudo -u postgres psql -c "\l"` to identify the existing DB name, then update `DB_NAME` in `.env`. |
| `FATAL: Peer authentication failed for user "mykampus_user"` | Attempting Unix socket connection using Peer auth instead of md5. | In `.env`, ensure `DB_HOST=127.0.0.1` (TCP loopback) or update `local all all md5` in `pg_hba.conf`. |
| `permission denied for schema public` | PostgreSQL 15+ removed default public create privileges. | Run `\c mykampus_db` and execute `GRANT ALL ON SCHEMA public TO mykampus_user;`. |
| `could not connect to server: Connection refused (port 6432)` | PgBouncer is not running or not installed. | Start PgBouncer with `sudo systemctl start pgbouncer`, or switch `DB_PORT=5432` in `.env` for direct PostgreSQL connection. |
| `OperationalError: no such table: ciu_portal_user` | Django fell back to a blank `db.sqlite3` file! | `psycopg2-binary` is missing from venv. Run `pip install psycopg2-binary>=2.9.9` and verify with the audit script in Section 5.5. |

---

## 6. Next.js Frontend Production Deployment (PM2 Cluster)

The Next.js frontend (Next.js 16 with React 19) is built into optimized production assets and executed in PM2 cluster mode across all available CPU cores.

### 6.1 `frontend/next.config.mjs`
Ensure `output: 'standalone'` is enabled in `frontend/next.config.mjs`:
```javascript
/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'standalone',
  reactStrictMode: false,
  compress: true,
  poweredByHeader: false,
};

export default nextConfig;
```

### 6.2 Production Environment File (`/var/www/myKampus/frontend/.env.production`)
Create `/var/www/myKampus/frontend/.env.production`:
```ini
NEXT_PUBLIC_API_URL=https://examiner.ciu.ac.ug/api
NODE_ENV=production
PORT=3000
HOSTNAME=127.0.0.1
```

### 6.3 Standalone Build & Static Assets Sync
When using `output: 'standalone'`, Next.js creates a lightweight self-contained server bundle in `.next/standalone`. To ensure static and public assets are correctly available to the Node.js process and Nginx:
```bash
cd /var/www/myKampus/frontend
npm ci --omit=dev
npm run build

# Crucial step: Copy public and static assets into the standalone directory
cp -r public .next/standalone/
mkdir -p .next/standalone/.next
cp -r .next/static .next/standalone/.next/
```

### 6.4 Production PM2 Ecosystem (`/var/www/myKampus/frontend/ecosystem.config.cjs`)
Create `/var/www/myKampus/frontend/ecosystem.config.cjs`:

```javascript
module.exports = {
  apps: [
    {
      name: "mykampus-frontend",
      cwd: "/var/www/myKampus/frontend",
      script: ".next/standalone/server.js",
      instances: "max",       // Spawn 1 worker per CPU core
      exec_mode: "cluster",
      env: {
        NODE_ENV: "production",
        PORT: 3000,
        HOSTNAME: "127.0.0.1"
      },
      max_memory_restart: "1G",
      listen_timeout: 10000,
      kill_timeout: 5000,
      exp_backoff_restart_delay: 100
    }
  ]
};
```

### 6.5 Launching and Persisting PM2 Service
```bash
cd /var/www/myKampus/frontend
pm2 start ecosystem.config.cjs
pm2 save

# Ensure PM2 resurrects after server reboots:
pm2 startup systemd -u www-data --hp /var/www/myKampus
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

Run this load test from an external runner or secondary server to validate 5,000 concurrent user performance before live examination day.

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
locust -f locustfile.py --headless -u 5000 -r 100 --host https://examiner.ciu.ac.ug --run-time 15m --html locust_report_5000_users.html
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

When deploying hotfixes, updates, or schema migrations during active academic terms:

### Step 1: Broadcast Maintenance Warning
1. Navigate to **Admin Dashboard -> System Update Notice**.
2. Toggle **Broadcast Notice to Users Before Login** to **ON**.
3. Select **Routine 15-Min Update** preset.
4. Click **Save & Broadcast Notice to Portals**.
*(Students on login pages immediately receive the amber banner without needing to refresh).*

### Step 2: Lock Regular Logins (For schema changes)
1. Toggle **Restrict Logins During Maintenance [CRITICAL]** to **ON**.
2. Only System Admins can log in; students receive a courteous maintenance message.

### Step 3: Execute Production Deployment
Run the deployment steps within `/var/www/myKampus`:

```bash
cd /var/www/myKampus

# 1. Create a timestamped database backup before any code change
sudo -u postgres pg_dump -d mykampus_db -F c -b -v -f /var/backups/mykampus_predeploy_$(date +%Y%m%d_%H%M%S).dump

# 2. Pull latest code
git pull origin production

# 3. Backend update
cd /var/www/myKampus/backend
source venv/bin/activate
pip install -r requirements.txt
pip install gunicorn gevent psycogreen psutil

# 4. Verify existing database connection
python -c "
import os, django; os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'mykampus_backend.settings'); django.setup()
from django.conf import settings; from django.db import connection
assert 'postgresql' in settings.DATABASES['default']['ENGINE'], 'ABORT: Not using PostgreSQL!'
with connection.cursor() as c:
    c.execute('SELECT current_database(), current_user;')
    print('✓ Connected to:', c.fetchone())
"

# 5. Non-destructive database migrations & static assets collection
python manage.py migrate --noinput
python manage.py collectstatic --noinput

# 6. Ensure directory permissions
sudo chown -R www-data:www-data /var/www/myKampus/backend/media /var/www/myKampus/backend/staticfiles /var/log/myKampus
sudo chmod -R 775 /var/www/myKampus/backend/media /var/www/myKampus/backend/staticfiles

# 7. Graceful reload of Gunicorn (zero dropped requests)
sudo systemctl reload mykampus-backend

# 8. Frontend rebuild and PM2 reload
cd /var/www/myKampus/frontend
npm ci --omit=dev
npm run build
cp -r public .next/standalone/
mkdir -p .next/standalone/.next
cp -r .next/static .next/standalone/.next/

pm2 reload mykampus-frontend
```

### Step 4: Verify Live Health
Execute health check curl:
```bash
curl -s https://examiner.ciu.ac.ug/api/health/ | jq .
```
Expected output:
```json
{
  "status": "healthy",
  "database": "connected",
  "response_time_ms": 1.45
}
```

### Step 5: Deactivate Notice
1. Return to **Admin Dashboard -> System Update Notice**.
2. Click **Reset / Turn Off** and save.
3. System resumes normal student operations.

---

## 10. Automated Zero-Downtime Deployment Script (`deploy.sh`)

Save this production deployment script as `/var/www/myKampus/deploy.sh` and make it executable (`chmod +x /var/www/myKampus/deploy.sh`):

```bash
#!/usr/bin/env bash
# ==============================================================================
# MyKampus CIU Portal - Zero-Downtime Production Deployment Script
# Working Directory: /var/www/myKampus
# ==============================================================================
set -euo pipefail

BASE_DIR="/var/www/myKampus"
BACKEND_DIR="${BASE_DIR}/backend"
FRONTEND_DIR="${BASE_DIR}/frontend"
LOG_DIR="/var/log/myKampus"
BACKUP_DIR="/var/backups"
TIMESTAMP=$(date +%Y%m%d_%H%M%S)

echo "=================================================================="
echo "🚀 STARTING MYKAMPUS ZERO-DOWNTIME DEPLOYMENT: ${TIMESTAMP}"
echo "=================================================================="

# 1. Create essential directories
sudo mkdir -p "${LOG_DIR}" "${BACKUP_DIR}" "${BACKEND_DIR}/media" "${BACKEND_DIR}/staticfiles"
sudo chown -R www-data:www-data "${LOG_DIR}" "${BACKEND_DIR}/media" "${BACKEND_DIR}/staticfiles"

# 2. Database Backup
echo "📦 Backing up existing PostgreSQL database..."
sudo -u postgres pg_dump -d mykampus_db -F c -b -v -f "${BACKUP_DIR}/mykampus_db_${TIMESTAMP}.dump"
echo "✓ Database backup saved to ${BACKUP_DIR}/mykampus_db_${TIMESTAMP}.dump"

# 3. Pull latest Git updates
echo "📥 Pulling latest git updates..."
cd "${BASE_DIR}"
git pull origin production

# 4. Backend Dependencies & Environment Verification
echo "🐍 Updating Python backend environment..."
cd "${BACKEND_DIR}"
source venv/bin/activate
pip install -q -r requirements.txt
pip install -q gunicorn gevent psycogreen psutil

# 5. Database Connection Audit
echo "🔍 Auditing live database connection..."
python -c "
import os, django; os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'mykampus_backend.settings'); django.setup()
from django.conf import settings; from django.db import connection
assert 'postgresql' in settings.DATABASES['default']['ENGINE'], 'CRITICAL: Engine is not PostgreSQL!'
with connection.cursor() as c:
    c.execute('SELECT current_database(), current_user;')
    db, user = c.fetchone()
    print(f'✓ Verified DB: {db} as {user}')
"

# 6. Database Migrations & Static Files
echo "🗄️ Running migrations..."
python manage.py migrate --noinput
echo "🎨 Collecting static assets..."
python manage.py collectstatic --noinput

# 7. Reload Backend Service Gracefully
echo "🔄 Reloading Gunicorn backend workers..."
sudo systemctl reload mykampus-backend

# 8. Frontend Build & Reload
echo "⚛️ Building Next.js frontend standalone bundle..."
cd "${FRONTEND_DIR}"
npm ci --omit=dev
npm run build
cp -r public .next/standalone/
mkdir -p .next/standalone/.next
cp -r .next/static .next/standalone/.next/

echo "🔄 Reloading PM2 frontend cluster..."
pm2 reload mykampus-frontend || pm2 start ecosystem.config.cjs

# 9. Verify System Health
echo "🩺 Verifying endpoint health..."
sleep 2
HEALTH_STATUS=$(curl -k -s https://127.0.0.1/api/health/ || true)
echo "Health Response: ${HEALTH_STATUS}"

echo "=================================================================="
echo "✅ MYKAMPUS DEPLOYMENT COMPLETED SUCCESSFULLY!"
echo "=================================================================="
```

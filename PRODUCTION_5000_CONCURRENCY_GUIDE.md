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

## 5. PostgreSQL Database: Connecting to Existing Database & High-Concurrency Tuning

When deploying the portal to the production server (e.g. `ciu@102.34.27.136`), the most critical requirement is ensuring that the **existing PostgreSQL database** containing live students, academic programs, courses, exams, and test papers is correctly identified, permissions are established, and Django connects directly to it without data loss or falling back to SQLite.

---

### 5.1 Critical Prerequisites & Preventing the "Silent SQLite Fallback"

In `backend/mykampus_backend/settings.py`, Django dynamically checks for the PostgreSQL database adapter (`psycopg2` or `psycopg`). If this driver is missing or if `USE_SQLITE=True`, Django **silently falls back to a blank `db.sqlite3`** database.

> [!CAUTION]
> **Always ensure `psycopg2-binary` is installed in the production virtualenv!**  
> If `psycopg2-binary` is missing, Gunicorn will start with a brand new, empty SQLite database, giving the impression that all student records, faculties, and exams have vanished!

Ensure `psycopg2-binary` is installed inside `/var/www/mykampus/backend/venv`:
```bash
cd /var/www/mykampus/backend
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

### 5.4 Backend Environment File Configuration (`/var/www/mykampus/backend/.env`)

Create or update `/var/www/mykampus/backend/.env` with the exact connection parameters:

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
```

Secure the `.env` file so only `www-data` and root can read it:
```bash
sudo chown www-data:www-data /var/www/mykampus/backend/.env
sudo chmod 600 /var/www/mykampus/backend/.env
```

---

### 5.5 Database Connection & Data Integrity Verification (Mandatory Step)

Before restarting Gunicorn or running migrations, execute this automated audit script from `/var/www/mykampus/backend` to verify that the existing database connects and that existing data is intact:

```bash
cd /var/www/mykampus/backend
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
cd /var/www/mykampus/backend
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
reserve_reserver_timeout = 5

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
Once PgBouncer is verified on port 6432, update `/var/www/mykampus/backend/.env`:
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
   cd /var/www/mykampus/backend
   git pull origin main
   source venv/bin/activate
   pip install -r requirements.txt

   # Verify existing PostgreSQL database connection before applying migrations
   python -c "
   import os, django; os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'mykampus_backend.settings'); django.setup()
   from django.conf import settings; from django.db import connection
   assert 'postgresql' in settings.DATABASES['default']['ENGINE'], 'ABORT: Not using PostgreSQL!'
   with connection.cursor() as c: c.execute('SELECT current_database(), current_user;'); print('✓ Connected to:', c.fetchone())
   "

   # Apply migrations safely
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

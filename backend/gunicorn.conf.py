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
import os

log_dir = "/var/log/myKampus"
if not os.path.exists(log_dir):
    try:
        os.makedirs(log_dir, exist_ok=True)
    except Exception:
        pass

if os.path.exists(log_dir) and os.access(log_dir, os.W_OK):
    accesslog = "/var/log/myKampus/gunicorn_access.log"
    errorlog = "/var/log/myKampus/gunicorn_error.log"
else:
    # Safe fallback to stdout/stderr so systemd captures logs without failing to start
    accesslog = "-"
    errorlog = "-"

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

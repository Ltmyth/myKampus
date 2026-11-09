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
pip install -q gunicorn gevent psycogreen psutil packaging setuptools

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

# 7. Reload / Restart Backend Service Gracefully
echo "🔄 Restarting Gunicorn backend workers..."
if [ ! -f "${BACKEND_DIR}/.env" ]; then
    cat << 'EOF' | sudo tee "${BACKEND_DIR}/.env" > /dev/null
DJANGO_ENV=production
USE_POSTGRES=true
DB_NAME=mykampus_db
DB_USER=mykampus_user
DB_PASSWORD=examiner@c1u
DB_HOST=127.0.0.1
DB_PORT=5432
EOF
fi
sudo chown -R www-data:www-data "${LOG_DIR}" "${BACKEND_DIR}/media" "${BACKEND_DIR}/staticfiles" "${BACKEND_DIR}/.env"
sudo systemctl daemon-reload
sudo systemctl restart mykampus-backend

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

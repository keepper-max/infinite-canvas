set -eu
umask 077
test "$(hostname)" = iZm5edijeycdxfyte4d9igZ
certbot certonly --webroot -w /var/www/certbot -d canvas2.shoumiren.online --non-interactive --agree-tos --register-unsafely-without-email
sed 's/canvas\.shoumiren\.online/canvas2.shoumiren.online/g' /etc/nginx/sites-available/shoumiren-canvas > /etc/nginx/sites-available/shoumiren-canvas2
nginx -t
systemctl reload nginx
cat > /etc/letsencrypt/renewal-hooks/deploy/shoumiren-canvas2-reload <<'EOF'
#!/bin/sh
set -eu
if [ "${RENEWED_LINEAGE:-}" = /etc/letsencrypt/live/canvas2.shoumiren.online ]; then
 nginx -t && systemctl reload nginx
fi
EOF
chmod 750 /etc/letsencrypt/renewal-hooks/deploy/shoumiren-canvas2-reload
cp /etc/nginx/sites-available/shoumiren-canvas2 /root/shoumiren-canvas2-20261029/canvas2.after
curl -fsS --resolve canvas2.shoumiren.online:443:127.0.0.1 https://canvas2.shoumiren.online/api/health/ready
curl -fsS --resolve canvas2.shoumiren.online:443:127.0.0.1 https://canvas2.shoumiren.online/ -o /dev/null
curl -fsS --resolve canvas2.shoumiren.online:443:127.0.0.1 https://canvas2.shoumiren.online/3d-director/ -o /dev/null

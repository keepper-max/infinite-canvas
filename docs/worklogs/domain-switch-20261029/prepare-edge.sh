set -eu
umask 077
test "$(hostname)" = iZm5edijeycdxfyte4d9igZ
backup=/root/shoumiren-canvas2-20261029
test ! -e "$backup"
mkdir "$backup"
tar -czf "$backup/nginx-before.tgz" /etc/nginx/sites-available /etc/nginx/sites-enabled /etc/letsencrypt/renewal /etc/letsencrypt/renewal-hooks 2>/dev/null
cp /etc/nginx/sites-available/shoumiren-canvas "$backup/canvas.before"
test ! -e /etc/nginx/sites-available/shoumiren-canvas2
cat > /etc/nginx/sites-available/shoumiren-canvas2 <<'EOF'
server {
 listen 80;
 listen [::]:80;
 server_name canvas2.shoumiren.online;
 location ^~ /.well-known/acme-challenge/ { root /var/www/certbot; default_type text/plain; try_files $uri =404; }
 location / { return 301 https://canvas2.shoumiren.online$request_uri; }
}
EOF
ln -s /etc/nginx/sites-available/shoumiren-canvas2 /etc/nginx/sites-enabled/shoumiren-canvas2
nginx -t
systemctl reload nginx
printf 'BACKUP=%s\n' "$backup"

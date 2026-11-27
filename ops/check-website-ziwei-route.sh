#!/bin/sh
set -eu

case "${1:-}" in
  --image)
    image="${2:?set the candidate Web image}"
    docker run --rm --entrypoint sh "$image" -ec '
      route=$(awk '\''/^[[:space:]]*location = \/api\/website\/ziwei\/interpret[[:space:]]*\{/ {found=1} found {print} found && /^[[:space:]]*}/ {exit}'\'' /etc/nginx/conf.d/default.conf)
      printf "%s\n" "$route" | grep -Fq '\''set $ziwei_upstream http://website-ziwei:3002;'\''
      printf "%s\n" "$route" | grep -Fq '\''proxy_pass $ziwei_upstream;'\''
      printf "%s\n" "$route" | grep -Fq '\''proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;'\''
    ' || { printf 'Web image is missing the website Ziwei route\n' >&2; exit 1; }
    ;;
  --live)
    # Invalid input exercises the route without consuming quota or calling a model.
    response="$(curl --silent --show-error --request POST \
      --header 'Origin: https://shoumiren.online' --header 'Content-Type: application/json' \
      --data '{}' --write-out '|%{http_code}' \
      'https://shoumiren.online/api/website/ziwei/interpret')"
    case "$response" in
      *'"code":"ZIWEI_INVALID_CHART"'*'|422') ;;
      *) printf 'Website Ziwei route did not reach chart validation\n' >&2; exit 1 ;;
    esac
    ;;
  *) printf 'Usage: check-website-ziwei-route.sh --image IMAGE | --live\n' >&2; exit 1 ;;
esac
printf 'website Ziwei route check passed\n'

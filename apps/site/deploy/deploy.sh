#!/usr/bin/env bash
# Build apps/site and publish it to the VPS that serves hayzen.ca.
# Usage: HAYZEN_DEPLOY_HOST=user@host apps/site/deploy/deploy.sh   (from WSL or any shell with your SSH key)
# site/ is swapped as a whole directory; the container is recreated because a bind mount keeps
# pointing at the old directory after a rename.
set -euo pipefail
: "${HAYZEN_DEPLOY_HOST:?set HAYZEN_DEPLOY_HOST=user@host}"
DIR="${HAYZEN_DEPLOY_DIR:-/var/www/hayzen}"
HERE="$(cd "$(dirname "$0")" && pwd)"
SITE="$(cd "$HERE/.." && pwd)"

if [[ ! "$DIR" =~ ^/[A-Za-z0-9._/-]+$ ]]; then
  echo "Invalid HAYZEN_DEPLOY_DIR: $DIR" >&2
  exit 1
fi

(cd "$SITE" && pnpm build)

tar -C "$SITE" -czf - dist -C "$HERE" compose.yml nginx.conf \
  | ssh "$HAYZEN_DEPLOY_HOST" "set -euo pipefail; mkdir -p '$DIR' && cd '$DIR' \
      && rm -rf site.new && mkdir site.new && tar -xzf - -C site.new \
      && mv site.new/compose.yml site.new/nginx.conf . \
      && rm -rf site.old && { [ -d site ] && mv site site.old || true; } && mv site.new/dist site && rm -rf site.new \
      && if docker compose up -d --force-recreate; then rm -rf site.old; else rm -rf site; [ -d site.old ] && mv site.old site; exit 1; fi"
echo "Deployed to $HAYZEN_DEPLOY_HOST:$DIR"

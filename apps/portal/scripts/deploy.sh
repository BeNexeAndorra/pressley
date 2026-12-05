#!/usr/bin/env bash
# Update the portal on the server from GitHub and restart it.
#
#   sudo -u <service user> /srv/pressley/apps/portal/scripts/deploy.sh
#
# Run it inside the server's clone of the repository. It refuses to run when
# the clone has local changes. Database migrations run when the service starts.
#
# Optional variables:
#   PORTAL_SERVICE  systemd unit to restart        (default: pressley-portal)
#   PORTAL_BRANCH   branch to deploy               (default: main)
#   PORTAL_HEALTH   health check URL               (default: http://127.0.0.1:8787/healthz)
set -euo pipefail

SERVICE="${PORTAL_SERVICE:-pressley-portal}"
BRANCH="${PORTAL_BRANCH:-main}"
HEALTH="${PORTAL_HEALTH:-http://127.0.0.1:8787/healthz}"

ROOT="$(git -C "$(dirname "$0")" rev-parse --show-toplevel)"
cd "$ROOT"

if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
	echo "The clone in $ROOT has local changes. Commit or discard them first." >&2
	exit 1
fi

before="$(git rev-parse --short HEAD)"
git fetch --quiet origin "$BRANCH"
git checkout --quiet "$BRANCH"
git merge --ff-only --quiet "origin/$BRANCH"
after="$(git rev-parse --short HEAD)"

if [ "$before" = "$after" ] && [ "${1:-}" != "--force" ]; then
	echo "Already up to date ($after). Use --force to reinstall and restart anyway."
	exit 0
fi

echo "Updating $before -> $after"
(cd apps/portal && npm ci --omit=dev --workspaces=false --no-audit --no-fund)

if command -v systemctl >/dev/null 2>&1 && systemctl list-unit-files "$SERVICE.service" >/dev/null 2>&1; then
	sudo systemctl restart "$SERVICE"
else
	echo "No systemd unit $SERVICE: restart the portal by hand." >&2
	exit 0
fi

for _ in $(seq 1 20); do
	if curl -fsS "$HEALTH" >/dev/null 2>&1; then
		echo "Portal is up ($after)."
		exit 0
	fi
	sleep 1
done
echo "The portal did not answer $HEALTH. Check: journalctl -u $SERVICE -n 50" >&2
exit 1

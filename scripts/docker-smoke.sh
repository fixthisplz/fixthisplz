#!/bin/sh
# Smoke test of a built hub image (spec §12): docker-smoke.sh IMAGE
# Starts it read-only on a new volume with a random secret and a free local port, then checks that it gets ready,
# logs its setup code, serves the widget, does not run as root, stops cleanly within the grace and stays under its
# size budget. It removes the container and the volume it created, whatever the outcome.
set -eu

IMAGE=${1:?usage: docker-smoke.sh IMAGE}
# The measured size (step 6: 233 MB) rounded up to 240, plus 20 for growth; raise it deliberately, never to make CI pass.
BUDGET_MB=260
STOP_GRACE_S=30
NAME="fixthisplz-smoke-$$"

cleanup() {
	docker rm -f "$NAME" >/dev/null 2>&1 || true
	docker volume rm "$NAME" >/dev/null 2>&1 || true
}
trap cleanup EXIT
fail() {
	echo "FAIL: $*" >&2
	docker logs "$NAME" >&2 2>&1 || true
	exit 1
}

size_mb=$(($(docker image inspect --format '{{.Size}}' "$IMAGE") / 1000000))
[ "$size_mb" -le "$BUDGET_MB" ] || fail "the image is $size_mb MB, over its budget of $BUDGET_MB MB"
echo "ok: image size $size_mb MB (budget $BUDGET_MB MB)"

docker volume create "$NAME" >/dev/null
docker run -d --name "$NAME" --read-only --stop-timeout "$STOP_GRACE_S" \
	-v "$NAME:/data" -p 127.0.0.1::3000 \
	-e FIXTHISPLZ_SECRET="$(head -c 32 /dev/urandom | base64)" -e FIXTHISPLZ_URL=http://localhost:3000 \
	"$IMAGE" >/dev/null
port=$(docker port "$NAME" 3000/tcp | head -n 1 | sed 's/.*://')
url="http://127.0.0.1:$port"

ready=""
for _ in $(seq 60); do
	if [ "$(curl -s -o /dev/null -w '%{http_code}' "$url/health/ready")" = 200 ]; then
		ready=yes
		break
	fi
	[ "$(docker inspect --format '{{.State.Running}}' "$NAME")" = true ] || fail "the hub exited before getting ready"
	sleep 1
done
[ -n "$ready" ] || fail "/health/ready did not answer 200 within 60 seconds"
echo "ok: /health/ready answers 200, with the file system read-only but /data"

docker logs "$NAME" 2>&1 | grep -q '"setupCode":"' || fail "no setup code in the log"
echo "ok: the setup code is logged"

docker exec "$NAME" sh -c 'wget -qO /dev/null "http://127.0.0.1:${PORT}/health/ready"' || fail "the HEALTHCHECK command fails"
echo "ok: the HEALTHCHECK command passes"

[ "$(docker exec "$NAME" id -u)" != 0 ] || fail "the hub runs as root"
echo "ok: the hub does not run as root"

[ "$(curl -s -o /dev/null -w '%{http_code} %{redirect_url}' "$url/widget.js")" = "302 $url/widget/index.js" ] ||
	fail "/widget.js does not redirect to /widget/index.js"
curl -sf "$url/widget/index.js" | grep -q FixThisPlz || fail "/widget/index.js is not the widget"
echo "ok: the widget is served at /widget.js"

started=$(date +%s)
docker stop "$NAME" >/dev/null
elapsed=$(($(date +%s) - started))
[ "$elapsed" -lt "$STOP_GRACE_S" ] || fail "docker stop took $elapsed seconds: the hub was killed"
code=$(docker inspect --format '{{.State.ExitCode}}' "$NAME")
[ "$code" = 0 ] || fail "the hub exited with code $code on docker stop"
echo "ok: docker stop ends in $elapsed seconds with exit code 0"

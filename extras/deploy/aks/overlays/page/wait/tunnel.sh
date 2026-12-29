#!/bin/sh
# Keeps a port-forward to the API of the backend open. It starts kubectl again when it ends, and ends it when the API does not
# answer through it three times in a row: a connection that is open can be dead, for example after the Mac slept. A new kubectl
# reads the access again, so a renewed token counts from then on.
trap 'exit 0' TERM
watch() {
  failed=0
  while sleep 2; do
    # For the liveness probe: the loop runs.
    touch /tmp/alive
    if wget -q -T 3 -O /dev/null http://127.0.0.1:8080/api/v1/health/liveness; then failed=0; else failed=$((failed + 1)); fi
    [ $failed -lt 3 ] || { killall -9 kubectl; failed=0; }
  done
}
watch 2>/dev/null &
while :; do
  /kubectl/bin/kubectl port-forward service/api --address=0.0.0.0 8080:8080 &
  wait $!
  sleep 0.2
done

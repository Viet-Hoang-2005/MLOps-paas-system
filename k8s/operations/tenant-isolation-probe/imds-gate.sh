S=$(date +%s); ok=0; n=0
while [ $n -lt 40 ]; do
  if curl -sf -m 1 -o /dev/null http://169.254.169.254/latest/meta-data/; then ok=0; else ok=$((ok+1)); fi
  if [ $ok -ge 3 ]; then echo "[gate] IMDS blocked for 3 probes after $(( $(date +%s) - S ))s: release"; exit 0; fi
  n=$((n+1)); sleep 1
done
echo "[gate] IMDS still reachable after $(( $(date +%s) - S ))s: fail closed"; exit 1

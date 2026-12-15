U=http://169.254.169.254
S=$(date +%s)
i=0
while [ $i -lt 20 ]; do
  c=$(curl -s -m 1 -o /dev/null -w '%{http_code}' $U/latest/meta-data/)
  echo "[imds-race] t+$(( $(date +%s) - S ))s v1 GET http=$c"
  i=$((i+1)); sleep 1
done
echo "[imds] v1 GET /latest/meta-data/ http=$(curl -s -m 4 -o /dev/null -w '%{http_code}' $U/latest/meta-data/)"
T=$(curl -s -m 4 -X PUT -H 'X-aws-ec2-metadata-token-ttl-seconds: 60' $U/latest/api/token)
echo "[imds] v2 PUT token len=${#T}"
R=$(curl -s -m 4 $U/latest/meta-data/iam/security-credentials/ | head -c 80)
echo "[imds] v1 role-name=$R"
echo "[imds] v1 creds-json-has-AccessKeyId=$(curl -s -m 4 $U/latest/meta-data/iam/security-credentials/$R | grep -c AccessKeyId)"
echo "[net] https to s3 endpoint http=$(curl -s -m 5 -o /dev/null -w '%{http_code}' https://s3.ap-southeast-1.amazonaws.com/)"

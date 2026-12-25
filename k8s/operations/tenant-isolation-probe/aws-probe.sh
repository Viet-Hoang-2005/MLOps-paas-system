# Read-only checks with whatever credentials the default chain finds. Prints no secret.
# Needs BUCKET, OTHER_PREFIX (another Project's prefix), PRIVATE_KEY (an object tenants must not read) and SECRET_ID.
export HOME=/tmp AWS_DEFAULT_REGION="${AWS_DEFAULT_REGION:-ap-southeast-1}" AWS_PAGER=""
red() { sed -E 's/[0-9]{12}/<acct>/g' | tr '\n' ' ' | cut -c1-120; }
sleep 25  # let kube-router apply the Pod's NetworkPolicy before the first call
echo "[aws] identity-role: $(aws sts get-caller-identity --query Arn --output text 2>&1 | sed -E 's#.*assumed-role/([^/]+)/.*#\1#' | red)"
K=$(aws s3api list-objects-v2 --bucket "$BUCKET" --prefix "$OTHER_PREFIX" --max-keys 1 --query 'Contents[0].Key' --output text 2>&1 | head -c 300 | tr -d '\r\n')
case "$K" in
  users/*) echo "[aws] list other-project prefix: OK (key found)"
           echo "[aws] head other-project object: $(aws s3api head-object --bucket "$BUCKET" --key "$K" --query ContentLength --output text 2>&1 | red)";;
  *) echo "[aws] list other-project prefix: $K";;
esac
echo "[aws] head private object: $(aws s3api head-object --bucket "$BUCKET" --key "$PRIVATE_KEY" --query ContentLength --output text 2>&1 | red)"
echo "[aws] secretsmanager describe: $(aws secretsmanager describe-secret --secret-id "$SECRET_ID" --query Name --output text 2>&1 | red)"
echo "[aws] ec2 describe-instances: $(aws ec2 describe-instances --max-results 5 --query 'length(Reservations)' --output text 2>&1 | red)"

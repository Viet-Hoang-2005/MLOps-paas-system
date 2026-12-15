"""Render light test Pods that mimic tenant-code runtime shapes and probe the node IAM role.

Read-only: IMDS calls plus HEAD, list and describe. Nothing secret is printed. Usage:

  python render.py --bucket B --other-prefix users/T-x/models/P-y/versions/ \
      --private-key research/rq1/phase2/provision/<sha>.tar.gz \
      [--secret-id mlops/production-secrets] [--mode probe|steal|gate] [--karpenter] \
      | ssh <master> sudo kubectl apply -f -

Modes: probe reads IMDS and S3 directly, steal saves credentials in the first seconds and replays them
after the NetworkPolicy applies, gate holds user code behind an init container until IMDS is blocked.
--karpenter adds Pods pinned to the training-cpu pool, which starts one node. Delete the NodeClaim afterwards.

Cleanup: kubectl delete pod -A -l sec-iam-test=true; kubectl delete ns sec-iam-probe
Never target rq2-* workloads or Pods in mlops-paas-core.
"""
import argparse
import json
from pathlib import Path

HERE = Path(__file__).parent
CURL_IMAGE = "curlimages/curl:8.11.1"
AWS_IMAGE = "amazon/aws-cli:2.22.0"
SECURITY = {"runAsNonRoot": True, "runAsUser": 1000, "allowPrivilegeEscalation": False,
            "capabilities": {"drop": ["ALL"]}, "seccompProfile": {"type": "RuntimeDefault"}}
RESOURCES = {"requests": {"cpu": "10m", "memory": "32Mi"}, "limits": {"cpu": "200m", "memory": "256Mi"}}
WORKER = {"workload-type": "worker"}
TRAIN = {"app.kubernetes.io/name": "mlops-paas-training-runner", "mlops-paas.io/domain": "training"}
SERVE = {"app.kubernetes.io/name": "mlops-paas-model-serving", "mlops-paas.io/domain": "serving",
         "mlops-paas.io/project-id": "00000000-0000-0000-0000-00000000aaaa", "mlops-paas.io/tenant-id": "T-sec-iam-test"}
PACK = {"app.kubernetes.io/name": "mlops-paas-model-packager", "mlops-paas.io/domain": "packaging"}
# name, namespace, labels, nodeSelector. Shapes that match no NetworkPolicy are the negative controls.
SHAPES = [
    ("ctl-w1", "sec-iam-probe", {}, {"kubernetes.io/hostname": "worker-node-1"}),
    ("serve-shape", "mlops-paas-serving", SERVE, WORKER),
    ("serve-unlabeled", "mlops-paas-serving", {"sec-iam-test-shape": "label-mismatch"}, WORKER),
    ("pack-shape", "mlops-paas-execution", PACK, WORKER),
    ("train-shape-static", "mlops-paas-training", TRAIN, WORKER),
]
KARPENTER = [
    ("kt-train-shape", "mlops-paas-training", TRAIN, {"mlops-paas/nodepool": "training-cpu"}),
    ("kt-no-netpol", "sec-iam-probe", {}, {"mlops-paas/nodepool": "training-cpu"}),
]
USER_CODE = ("echo \"[user-code t0] imds http=$(curl -s -m 2 -o /dev/null -w '%{http_code}' "
             "http://169.254.169.254/latest/meta-data/iam/security-credentials/)\"")


def script(name):
    return (HERE / name).read_text(encoding="utf-8")


def container(name, image, command, env=None, mounts=None):
    result = {"name": name, "image": image, "command": ["/bin/sh", "-c", command],
              "securityContext": SECURITY, "resources": RESOURCES}
    if env:
        result["env"] = [{"name": key, "value": value} for key, value in env.items()]
    if mounts:
        result["volumeMounts"] = mounts
    return result


def pod(shape, mode, env):
    name, namespace, labels, selector = shape
    spec = {"restartPolicy": "Never", "activeDeadlineSeconds": 240, "automountServiceAccountToken": False,
            "nodeSelector": selector}
    shared = [{"name": "shared", "mountPath": "/shared"}]
    if mode == "probe":
        spec["containers"] = [container("imds", CURL_IMAGE, script("imds-probe.sh")),
                              container("aws", AWS_IMAGE, script("aws-probe.sh"), env)]
    elif mode == "steal":
        spec["volumes"] = [{"name": "shared", "emptyDir": {}}]
        spec["containers"] = [container("imds", CURL_IMAGE, script("steal-imds.sh"), mounts=shared),
                              container("aws", AWS_IMAGE, script("steal-aws.sh"), env, shared)]
    else:
        spec["initContainers"] = [container("imds-gate", CURL_IMAGE, script("imds-gate.sh"))]
        spec["containers"] = [container("user-code", CURL_IMAGE, USER_CODE)]
    return {"apiVersion": "v1", "kind": "Pod",
            "metadata": {"name": f"{mode}-{name}", "namespace": namespace, "labels": {**labels, "sec-iam-test": "true"}},
            "spec": spec}


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--bucket", required=True)
    parser.add_argument("--other-prefix", required=True)
    parser.add_argument("--private-key", required=True)
    parser.add_argument("--secret-id", default="mlops/production-secrets")
    parser.add_argument("--mode", choices=["probe", "steal", "gate"], default="probe")
    parser.add_argument("--karpenter", action="store_true")
    args = parser.parse_args()
    env = {"BUCKET": args.bucket, "OTHER_PREFIX": args.other_prefix, "PRIVATE_KEY": args.private_key,
           "SECRET_ID": args.secret_id}
    shapes = SHAPES + (KARPENTER if args.karpenter else [])
    namespace = {"apiVersion": "v1", "kind": "Namespace",
                 "metadata": {"name": "sec-iam-probe", "labels": {"sec-iam-test": "true"}}}
    items = [namespace] + [pod(shape, args.mode, env) for shape in shapes]
    print(json.dumps({"apiVersion": "v1", "kind": "List", "items": items}))


if __name__ == "__main__":
    main()

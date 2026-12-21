# Workload isolation

Training and dynamic model workers execute tenant-controlled artifacts.

Required controls:

- Dedicated training (`mlops-paas-training`) and model runtime (`mlops-paas-serving`) namespaces, with least-privilege service accounts.
- Disable service-account token automount unless required.
- Pod Security admission/profile and restrictive security contexts.
- Default-deny ingress and egress with explicit DNS/storage/callback exceptions.
- Resource quotas, limits, timeouts, and process/container cancellation.
- Block cloud instance metadata from pods.
- Prefer gVisor, Kata, or equivalent sandboxing for hostile code.
- Separate trusted reporter/control containers from tenant code.
- No `envFrom` shared application Secret in tenant workloads.

Current repository security manifests must be checked for actual root/overlay inclusion; an unreferenced NetworkPolicy provides no protection.

Treat uploaded training code and model packages as untrusted. Check [.skops loading](../../../../services/model-packager/src/mlops_transformer.py), [requirements checks](../../../../services/model-packager/src/security.py) and package source restrictions before deserialization or installation. Verify actual node role, IMDS protection, service account, network policy and Pod placement for each workload. Distinguish proposed per-Pod IAM from credentials actually configured. A shared node or a namespace name alone cannot prove tenant isolation.

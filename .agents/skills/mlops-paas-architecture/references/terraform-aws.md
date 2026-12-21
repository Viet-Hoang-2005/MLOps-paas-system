# Terraform ownership and handoff

Read [AWS composition](../../../../terraform/aws/main.tf) and the selected variables before planning. Network and security own connectivity, compute owns static EC2, IAM owns roles and profiles, storage owns artifact, runtime log and Harbor buckets, secrets owns secret resources, DNS and ALB own AWS routing and certificates, billing owns budget configuration. Verify module conditions and actual names through [outputs](../../../../terraform/aws/outputs.tf). MinIO is the normal local object store.

Check account, region, workspace and state before interpreting a plan. Follow AWS load balancer and certificate validation outputs into the independent [Cloudflare configuration](../../../../terraform/cloudflare/). Distinguish API and registry origins from tunnel traffic. Use [installation](../../../../INSTALL.md) for handoff and teardown.

Inventory controller-created NodeClaims, EC2 instances, PVCs, CSI volumes and retained snapshots separately from Terraform state. Verify ownership, retention, backup and user intent before deleting anything. Check residual resources by ID after authorized teardown. A missing state entry alone cannot establish that a resource is disposable.

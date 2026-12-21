# Working in MLOps PaaS

1. Identify the requested outcome and environment. Distinguish Docker local, K3s desired state, a live cluster and offline research.
2. Inspect Git status and the relevant diff. Preserve existing work, including staged changes and local documentation edits.
3. Choose the closest skill below. For orientation or unclear ownership start with [Overview](.agents/skills/mlops-paas-overview/SKILL.md). Read only the references needed for this task.
4. Trace the caller through the first failing boundary to the state owner. Check code, settings, manifests and tests against documentation.
5. Change the owner and preserve its callers, tenant boundaries and retry semantics. Check both producers and consumers for contract changes.
6. Run the smallest relevant tests, then affected quality gates. Report what ran, where, and what remains unverified. A rendered manifest cannot establish live readiness.

| Start here | Use for | Also consult when crossing boundaries |
|---|---|---|
| [Frontend](.agents/skills/mlops-paas-frontend/SKILL.md) | React routes, state, UI, i18n | CT for setup and replay screens, Backend for API changes |
| [Backend](.agents/skills/mlops-paas-backend/SKILL.md) | Django, Python services, jobs, prediction contracts | Frontend and CT for changed payloads |
| [CT and Replay](.agents/skills/mlops-paas-ct-replay/SKILL.md) | Live CT, simulations, Gate, cutover, Matrix, RQ1/RQ2 | Backend and Deployment for execution, Security for permissions |
| [Environment](.agents/skills/mlops-paas-environment/SKILL.md) | Compose overlays, settings, runtime diagnosis | Deployment for K3s rollouts |
| [Infrastructure](.agents/skills/mlops-paas-architecture/SKILL.md) | Terraform, Ansible, K3s bootstrap, node capacity | Security for IAM, Deployment for scheduling |
| [Deployment](.agents/skills/mlops-paas-deployment/SKILL.md) | GitOps, Argo, image promotion, pending Pods | Infrastructure for node provisioning, Environment for runtime settings |
| [Security](.agents/skills/mlops-paas-security/SKILL.md) | Tenancy, credentials, S3 permissions, untrusted workloads | Infrastructure and Environment for effective access |

## Maintain this map

Update the owning reference when moving ownership, changing a contract, lifecycle, security boundary, execution backend, deployment or test procedure. Link the canonical source instead of duplicating volatile values. Small fixes with unchanged guidance need no documentation churn.

From the repository root run `python scripts/validate_agent_skills.py` (Python 3.12, PyYAML from [validation requirements](k8s/verify/requirements.txt)). Use inline relative Markdown links for repo targets, with exact filename case. Check the selected route against a realistic task as well.

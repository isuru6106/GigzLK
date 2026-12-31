# Azure Linux VM/VPS readiness checklist (unprovisioned template)

Review-only template. No Azure resources, DNS, keys, firewall rules, routes or runtime
activation are created. Select subscription/region/VM sizing, network ranges, owners,
backup location and deployment approval through the team; do not put tenant IDs,
credentials or private addresses into committed evidence. No production SLOs are set.

- [ ] Record approved subscription boundary/region, measured CPU/RAM/disk capacity,
  immutable image digests, vulnerability review and operator/on-call ownership.
- [ ] Private VNet/subnets; NSG inbound default deny. PostgreSQL/Redis/Auth/Learning/
  brokers and monitoring get no public IP/ports. Use isolated Docker data/monitoring
  networks as in compose.production-readiness.yaml; no host-network shortcut.
- [ ] Publish only separately approved ingress 443. Port 80 is optional solely for
  reviewed redirect/ACME challenge design; never an application/internal route.
  Keep current deny-only TLS ingress unchanged until exact business routes approved.
- [ ] Operator access through reviewed Azure Bastion/VPN/JIT restricted source paths,
  least-privilege RBAC, MFA and audited SSH keys; never broad 0.0.0.0/0 SSH or password
  login. Recovery console access and break-glass ownership need review, not Admin UI.
- [ ] DNS ownership and exact hostname/SNI allowlist; real certificate chain and
  hostname validation, TLS1.2/1.3, mounted private key with UID/ACL separation.
  Test renewal/dry-run, expiry alert, atomic replacement, reload and rollback.
  Do not solve renewal by disabling verification or exposing /internal or metrics.
- [ ] Store secrets outside Git/builds via approved managed/mounted files. Keep
  migration owner separate from restricted runtime credentials; rotate and audit.
  Auth assertion issuer/subject/audience/key registration remains receiver-specific.
- [ ] Preserve reviewed ordered migrations and unchanged Learning 005 role bridge;
  owner maintenance window/checksums/lock budgets and pre-rollout restore evidence.
  Never provision grants or run migrations implicitly during application startup.
- [ ] Encrypt disks AND independent off-host backups; review retention/immutability,
  key recovery, access separation, scheduled freshness alerts and restore drills.
  Define/measure RPO/RTO and independent authority recovery before cutover.
- [ ] Private authenticated operator monitoring, expected-replica inventory, approved
  exporters/limits and actual alert delivery/RESOLVED/on-call drill. Missing metrics
  or blank dashboards are unverified readiness, not healthy service evidence.
- [ ] Staged deployment/drain/rollback, host patching/reboots, resource/log quotas,
  independent-control fencing, incident recovery and explicit environment approval.

No checklist completion alone unlocks DOMAIN_ATTACHMENT_READY=False,
CHAT_REDACTION_RELAY_ENABLED=false, denied Crew transport or locked Admin panels.
Learning runtime gets no UPDATE/DDL; 005_read_locks.sql and nine-role defaults remain
unchanged. Phase 4 E2E cannot substitute for implementation, provisioning, owner
ratification and explicit activation authorization.

See [platform and backup review](member4-platform-observability-backup-readiness-v1.md)
and [existing container boundaries](member4-phase4-container-readiness-v1.md).

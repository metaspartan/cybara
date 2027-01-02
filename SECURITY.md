# Security Policy

Cybara is an open-source AI agent platform with a CLI, web UI, and desktop apps.
We take the integrity of release artifacts and the handling of user secrets
seriously. This document covers supported versions, reporting vulnerabilities,
and how releases are protected.

## Reporting a Vulnerability

**Please do not file public GitHub issues for security problems.**

Instead, report vulnerabilities privately using GitHub's advisory system:

1. Go to **Security → Advisories → Report a vulnerability** on the
   [`metaspartan/cybara`](https://github.com/metaspartan/cybara/security/advisories/new)
   repository, **or**
2. Email the maintainer directly.

Please include:

- A description of the issue and its impact.
- Steps to reproduce (proof-of-concept, minimal config, etc.).
- Affected versions, if known.
- Any suggested fix.

We aim to acknowledge reports within **72 hours** and to publish a fix and CVE
(if warranted) within **30 days**, coordinating disclosure with you.

## Supported Versions

Only the **latest** release line receives security fixes. Older releases are not
patched — use `cybara update` to stay current.

## Release Integrity

Cybara ships three kinds of artifacts from GitHub Releases; each is protected as
follows:

| Artifact | Verification |
| --- | --- |
| Compiled CLI binaries (`cybara-<os>-<arch>`) | Each ships with a `<asset>.sha256` sidecar, combined `SHA512SUMS.txt` (NSA CNSA 2.0 Grover-resistant digest) + `SHA256SUMS.txt`, **ML-DSA-87 (NIST FIPS 204 Level 5 / NSA CNSA 2.0)** detached signatures (`*.mldsa87.sig` + `cybara-release-mldsa87.pub`), and GitHub SLSA Build Provenance attestations. `cybara update` verifies SHA-256 and, when published, verifies `SHA512SUMS.txt` + ML-DSA-87 fail-closed before installing. |
| Tauri desktop installers (macOS/Windows/Linux) | Signed with **ML-DSA-87 (NIST FIPS 204 Level 5 / NSA CNSA 2.0)** over `SHA512SUMS.txt`, `SHA256SUMS.txt`, and `latest.json`, plus GitHub SLSA Build Provenance (`actions/attest-build-provenance`). `cybara-updater.pub` / `.sig` are published solely for legacy `tauri-plugin-updater` v2 wire compatibility and are **not** relied upon for post-quantum authenticity. |
| Native macOS `.app` bundles | Codesigned and notarized with an Apple Developer ID when configured; listed in `SHA512SUMS.txt` and `SHA256SUMS.txt`, signed with ML-DSA-87, and attested via GitHub SLSA Build Provenance. |

## Post-Quantum Cryptography (NIST & NSA CNSA 2.0)

Cybara uses **only** NIST FIPS 203/204 and NSA CNSA 2.0 approved post-quantum algorithms for its own cryptography — **zero RSA** and **zero standalone classical elliptic-curve (Ed25519 / X25519 / ECDSA)** key exchange or signing:

- **Key Establishment**: `ML-KEM-1024` (NIST FIPS 203, Category 5 / NSA CNSA 2.0)
- **Digital Signatures** (releases, peer-to-peer pairing/envelopes, system backups): `ML-DSA-87` (NIST FIPS 204, Category 5 / NSA CNSA 2.0)
- **Symmetric Encryption & KDF**: `AES-256-GCM`, `HKDF-SHA-512`, `HMAC-SHA-512`, `SHA-512`, and `scrypt-N32768` (256-bit salt) for password-wrapped backup keys.

To manually verify any release artifact (including Windows x64 NSIS / MSI installers) after download:

```bash
# 1. Verify post-quantum ML-DSA-87 (FIPS 204 Level 5) signature + SHA-512 digest
cybara security verify-release Cybara_<version>_x64-setup.exe \
  --sums SHA512SUMS.txt \
  --sig SHA512SUMS.txt.mldsa87.sig \
  --pub cybara-release-mldsa87.pub

# 2. Verify GitHub SLSA build provenance (binds asset digest to commit & release.yml workflow)
gh attestation verify Cybara_<version>_x64-setup.exe -R metaspartan/cybara

# 3. Verify SHA-512 / SHA-256 digest and classical Tauri/minisign signature
sha512sum -c --ignore-missing SHA512SUMS.txt
minisign -Vm Cybara_<version>_x64-setup.exe -p cybara-updater.pub
```

### Release gating

A release can only be cut after the full CI suite passes (`bun run check:ci`:
typecheck, lint, LOC guard, smoke tests, dead-code report). Tag-triggered builds
run the checks unconditionally; the `skip_tests` escape hatch applies only to
manual `workflow_dispatch` runs.

## Signing Secrets (for maintainers)

Releases require the following repository secrets to be configured. Without
them, the desktop in-app updater and/or macOS Gatekeeper approval will fail:

- `TAURI_SIGNING_PUBLIC_KEY`, `TAURI_SIGNING_PRIVATE_KEY`,
  `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` — required for desktop auto-updates.
- `CYBARA_PQ_RELEASE_SIGNING_PUBLIC_KEY`, `CYBARA_PQ_RELEASE_SIGNING_PRIVATE_KEY` —
  NIST FIPS 204 Level 5 (**ML-DSA-87 / CNSA 2.0**) post-quantum release signing keypair.
- `APPLE_DEVELOPER_ID_CERTIFICATE_P12`,
  `APPLE_DEVELOPER_ID_CERTIFICATE_PASSWORD`,
  `APPLE_DEVELOPER_ID_SIGNING_IDENTITY`, `APPLE_KEYCHAIN_PASSWORD` — codesigning.
- `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID` — notarization.

Generate the classical Tauri updater keypair and the post-quantum ML-DSA-87 release signing keypair:

```bash
bunx @tauri-apps/cli signer generate -w ~/.cybara/tauri-updater.key
cybara security keygen-pq --out ~/.cybara/pq-release-keys
```

Store the private keys as repo secrets and the public keys as
`TAURI_SIGNING_PUBLIC_KEY` and `CYBARA_PQ_RELEASE_SIGNING_PUBLIC_KEY`. Never commit private signing keys to the repository.

## Local API trust model

The HTTP API binds to `127.0.0.1` by default and requires an API key. For local
development convenience, **same-origin browser requests** (the bundled web UI,
identified by the `Sec-Fetch-Site: same-origin` signal) are allowed without a
token. Non-browser local clients (curl, scripts, other processes) must present
the API key — they do **not** inherit the bypass. To require the key for every
request (including the web UI), set `CYBARA_REQUIRE_AUTH=1`. Only expose the API
beyond localhost (`--expose` / `CYBARA_HOST`) on a trusted network; the API key
is then mandatory for all callers.

Dangerous tools (shell/code execution, file writes, wallet sends, computer-use)
are additionally gated by the dangerous-tool approval policy
(`tool_approval_mode`). Wallet sends honor an optional recipient allowlist and
per-transaction cap (`wallet` agent policy). Provider credentials are stored in
`~/.cybara/data/platform.db` with owner-only file permissions.

## Third-party channels (use at your own risk)

The **WhatsApp** channel uses [`whatsapp-web.js`](https://github.com/pedroslopez/whatsapp-web.js),
an **unofficial, reverse-engineered** automation of WhatsApp Web that is **not**
affiliated with or endorsed by WhatsApp/Meta. Automating WhatsApp this way may
violate WhatsApp's Terms of Service and **can get your account banned**. The
WhatsApp channel is opt-in; enable it only if you accept that risk. Other
channels (Discord, Telegram, Slack, Signal, SMS, email) use official or
documented APIs.

## Scope

This policy covers the Cybara codebase and its official release artifacts. It
does **not** cover third-party MCP servers, plugins, or models you connect to
after install — configure those per their own security guidance.

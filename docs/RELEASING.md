# Releasing Panel (Windows)

Panel ships **two independent signatures**, and both matter:

| Signature | Protects against | Key material |
| --- | --- | --- |
| **Authenticode** (installer + `panel.exe`) | Windows SmartScreen warnings, tampered downloads | Code signing certificate (`.pfx` or Azure Trusted Signing) |
| **Updater manifest** (`latest.json` + installer `.sig`) | A malicious or corrupted update being installed by the in-app updater | Minisign keypair (`TAURI_SIGNING_PRIVATE_KEY`) |

The updater signature is **mandatory** — `release-windows.yml` refuses to build without it, because shipping an unsigned `latest.json` would let any server-side compromise push arbitrary code to every installed copy. Authenticode is *highly recommended* but optional, so the pipeline still works while a certificate is being purchased.

---

## 1. One-time setup

### 1.1 Updater keypair

A minisign keypair was generated into `.tauri/` (gitignored) when this pipeline was set up:

```
.tauri/panel-updater.key       # PRIVATE — never commit, never share
.tauri/panel-updater.key.pub   # PUBLIC  — already embedded in src-tauri/tauri.conf.json
```

The public key lives in `src-tauri/tauri.conf.json` at `plugins.updater.pubkey`. Every `latest.json` and every installer signature is verified against it at runtime, so **losing or rotating the private key means existing installs can no longer receive updates** (they would need a manual reinstall). Back the private key up in a password manager or your secrets vault before the first public release.

Add the private key as a repository secret:

| Secret | Value |
| --- | --- |
| `TAURI_SIGNING_PRIVATE_KEY` | Full contents of `.tauri/panel-updater.key` |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | Key password, or empty if the key has none |

```powershell
# Print the private key so you can paste it into GitHub → Settings → Secrets and variables → Actions
Get-Content .tauri/panel-updater.key -Raw
```

> The generated key has no password (Tauri CLI warns about this). Regenerate with a password if your threat model needs it:
> ```powershell
> $env:CI = "true"
> npm run tauri signer generate -- --ci -w .tauri/panel-updater.key -p "your-strong-password" -f
> ```
> Then copy the new `plugins.updater.pubkey` from `.tauri/panel-updater.key.pub` into `tauri.conf.json`, update both secrets, and re-release. Old installs must be re-installed manually because their embedded public key no longer matches.

### 1.2 Authenticode certificate

Pick one:

**Option A — `.pfx` certificate from a CA (DigiCert, Sectigo, SSL.com, …).** OV certificates are cheapest; EV certificates get SmartScreen trust immediately. Export to `.pfx` and base64-encode it:

```powershell
$bytes = [System.IO.File]::ReadAllBytes("C:\path\to\panel-codesign.pfx")
[System.Convert]::ToBase64String($bytes) | Set-Clipboard
```

| Secret | Value |
| --- | --- |
| `WINDOWS_CERTIFICATE` | base64 of the `.pfx` |
| `WINDOWS_CERTIFICATE_PASSWORD` | `.pfx` export password |

The workflow imports the certificate into `Cert:\CurrentUser\My`, signs with the resulting thumbprint (SHA-256, DigiCert RFC 3161 timestamp), and then verifies every installer with `signtool verify /pa`.

**Option B — Azure Trusted Signing** (no long-lived `.pfx`; signs per build). Add an `azure/trusted-signing-action` step before the build and set `bundle.windows.signCommand` in the merged config instead of `certificateThumbprint`, e.g.:

```json
{ "bundle": { "windows": { "signCommand": "trusted-signing-cli -e <endpoint> -a <account> -c <profile> %1" } } }
```

Then drop `certificateThumbprint`/`digestAlgorithm`/`timestampUrl` from the compose step. Set `WINDOWS_CERTIFICATE` empty in that case so the PFX path stays off.

**Option C — no certificate (current state; acceptable for now).** Leave `WINDOWS_CERTIFICATE` and `WINDOWS_CERTIFICATE_PASSWORD` unset. This is the recommended choice until you own a paid code-signing certificate. The pipeline:

- skips the certificate import and the `signtool verify` step automatically (both are gated on `WINDOWS_CERTIFICATE != ''`),
- still produces **signed** `latest.json` and updater artifacts, so in-app updates stay cryptographically verified,
- writes an **unsigned-build** note into the release body automatically, telling users about the SmartScreen prompt (*More info → Run anyway*).

When you buy a certificate later, add the two secrets — no workflow changes are needed, and the next release body switches to the signed wording automatically.

### 1.3 Secrets summary

| Secret | Required | Purpose |
| --- | --- | --- |
| `TAURI_SIGNING_PRIVATE_KEY` | ✅ yes | Signs `latest.json` and updater artifacts |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | optional | Password for the key above |
| `WINDOWS_CERTIFICATE` | optional *(unset for now)* | base64 `.pfx` for Authenticode |
| `WINDOWS_CERTIFICATE_PASSWORD` | optional *(unset for now)* | `.pfx` password |
| `GITHUB_TOKEN` | automatic | Creates the release and uploads assets |

With only the updater key configured, releases are **unsigned but still update-safe**: Windows may
show a SmartScreen prompt on first install, while in-app updates remain verified against
`plugins.updater.pubkey`.

---

## 2. What the pipeline produces

`.github/workflows/release-windows.yml` runs on any `v*` tag:

1. Downloads BSD-licensed `pdfium.dll`, runs `npm ci`, `npm test`, `npm run build`, `cargo fmt --check`, `cargo clippy -D warnings`, `cargo test`.
2. Fails fast if the updater signing key is missing.
3. Imports the Authenticode certificate (when configured).
4. Composes a merged Tauri config in `$RUNNER_TEMP/panel-release-config.json` that adds:
   - `bundle.resources = ["libs/x64/pdfium.dll"]`
   - `bundle.createUpdaterArtifacts = true`
   - `bundle.windows.certificateThumbprint` / `digestAlgorithm` / `timestampUrl` (only when a certificate is present)
   - `plugins.updater.endpoints = ["https://github.com/<owner>/<repo>/releases/latest/download/latest.json"]` — derived from `${{ github.repository }}`, so **no placeholder URLs are committed** to `tauri.conf.json`.
5. Builds NSIS + MSI with `tauri-action`, uploading:
   - `Panel_<version>_x64-setup.exe` + `.sig`
   - `Panel_<version>_x64_en-US.msi` + `.sig`
   - `latest.json` (the signed update manifest; NSIS is preferred via `updaterJsonPreferNsis: true`)
6. Verifies `*.sig` files exist, and runs `signtool verify /pa` on each installer when signing is on.

The release is **published directly** as the latest release (`releaseDraft: false`, `prerelease: false`). The in-app updater polls `releases/latest/download/latest.json` and immediately sees it.

> Because the endpoint is `releases/latest/...`, a published release is immediately offered to every installed copy. Set `releaseDraft: true` if you want manual review before publishing.

---

## 3. Shipping a release

1. Bump the version in **all three** places (they must agree, and must be greater than the published one):
   - `package.json` → `version`
   - `src-tauri/tauri.conf.json` → `version`
   - `src-tauri/Cargo.toml` → `version`
2. Update `CHANGELOG.md` (move items out of *Unreleased*, add the date).
3. Commit, then tag and push:

```powershell
git commit -am "release: v0.3.0"
git tag v0.3.0
git push origin main --tags
```

4. Watch the *Release Windows Installer* workflow, then publish the draft release.
5. Smoke-test the update: install the previous version, open **Settings → Check for Updates**, confirm the new version is offered and installs.

### Local signed build (no CI)

```powershell
$env:TAURI_SIGNING_PRIVATE_KEY = Get-Content .tauri/panel-updater.key -Raw
npm run tauri build -- --config docs/tauri.release.example.json
```

`docs/tauri.release.example.json` mirrors the CI merge (updater artifacts on, endpoint left empty for a local run). Signature files land next to the installers in `src-tauri/target/release/bundle/`.

---

## 4. Verifying a published release

```powershell
# Authenticode: expect "Successfully verified" and a timestamp
signtool verify /pa /v .\Panel_0.3.0_x64-setup.exe

# Updater manifest signature: latest.json must contain a "signature" whose base64
# minisign payload verifies against plugins.updater.pubkey in tauri.conf.json
Invoke-RestMethod https://github.com/<owner>/<repo>/releases/latest/download/latest.json | ConvertTo-Json -Depth 8
```

The same check the app performs at runtime can be reproduced with the Tauri CLI:

```powershell
npm run tauri signer -- sign --help   # shows the minisign signing/verification surface
```

---

## 5. Troubleshooting

| Symptom | Cause / fix |
| --- | --- |
| `TAURI_SIGNING_PRIVATE_KEY is not configured` | Add the secret; see 1.1. |
| `No updater signature files (*.sig) were produced` | `bundle.createUpdaterArtifacts` did not merge — check the "Compose merged Tauri release config" step output. |
| App says "Panel is up to date" while a newer release exists | Release still a draft, or its `version` is not greater than the installed one, or `latest.json` is missing from the release assets. |
| Update download fails signature verification | The shipped `plugins.updater.pubkey` does not match the private key used to sign. Re-release with a matching pair. |
| SmartScreen still warns despite signing | OV certificates build reputation over time; only EV starts trusted. |
| `signtool` not found in the verify step | The runner image changed; pin `windows-2022` or install the Windows SDK. |

# Security Policy

## Supported Versions

Security fixes are applied to the latest release on the `main` branch.

| Version | Supported |
| ------- | --------- |
| Latest release (`main`) | Yes |
| Older releases | No |

## Reporting a Vulnerability

Please **do not** open a public GitHub issue for security vulnerabilities.

Instead, report vulnerabilities privately through GitHub Security Advisories:

- [Report a vulnerability](https://github.com/Gorkem-Taha/Ewog/security/advisories/new)

Please include:

1. A clear description of the vulnerability and its potential impact.
2. Steps to reproduce or a minimal proof of concept.
3. Affected platform (Windows / Linux) and Ewog version.

We aim to acknowledge reports within 72 hours and coordinate a fix before public disclosure.

## Security & Privacy Model

- Ewog operates locally inside your Discord desktop client and does not run any telemetry or analytics backend.
- Third-party network access is restricted to explicitly allowlisted hosts in `src/main/csp/index.ts` and native plugin helpers (such as GitHub Releases for SHA-256 verified updates and LRCLIB for lyrics).
- Sensitive local data (such as encrypted backups or media albums) uses the operating system keychain/DPAPI or user-supplied passphrases.
- Review [PRIVACY_POLICY.md](./PRIVACY_POLICY.md) for additional details.

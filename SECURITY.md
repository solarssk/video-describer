# Security

## Reporting a vulnerability

If you find a security issue — hardcoded credentials, an injection vector, an unsafe dependency — please don't open a public GitHub issue.

Instead, use GitHub's private reporting:
**[Report a vulnerability →](https://github.com/solarssk/video-describer/security/advisories/new)**

Or reach out directly via email if you prefer.

## What to expect

- You'll get an acknowledgement within a few days
- If the issue is valid, a fix will be prioritised and a patched version released
- You'll be credited in the changelog unless you'd prefer otherwise

## Scope

The app binds to loopback by default and has no authentication. Keep the port private. The main things worth reporting:

- API keys leaking through logs or output files
- Unsafe handling of file paths from user input
- Dependencies with known CVEs not yet caught by Dependabot

## Out of scope

- Issues in third-party dependencies (report those upstream; Dependabot will handle updates here)
- Theoretical vulnerabilities without a realistic attack path on a local-only tool

## Media access in 0.5

The native picker registers selections on the server. Preview, start and
conversion require a selection ID. IDs expire after an hour of inactivity.
Resuming a saved batch creates a fresh ID from the local manifest.

Manual entry is available only when MEDIA_ROOT is set. Use a dedicated,
trusted directory. This setting limits manual input only. It does not
sandbox the CLI, native picker, saved batches or output writes. Keep
config.json and batch_state.json private and restrict write access to
the application and media directories.

Docker sets MEDIA_ROOT to /media. If binding to all interfaces inside
the container, publish the port only on the host's loopback interface.

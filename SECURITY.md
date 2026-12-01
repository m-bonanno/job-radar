# Security

Job Radar runs on your own computer and holds personal data (CV, home address, job history), so
security reports are very welcome.

## Reporting a vulnerability

Please **don't open a public issue**. Use GitHub's private
[security advisory form](../../security/advisories/new) for this repository instead. You'll get an
answer within a week; fixes are released as a new version and credited if you wish.

## Scope and design

- The web UI listens on `127.0.0.1` by default. With `HOST=0.0.0.0` other devices on the network
  must use `UI_PASSWORD` (HTTP Basic, with a lockout after repeated wrong passwords).
- Writes require a JSON body and a matching `Origin`; the `Host` header is checked against the
  names of this machine (DNS rebinding).
- There is no `trustProxy`: don't put a reverse proxy on the same machine in front of it, or every
  request would look local.
- Keys set in the app are stored in the local database and never sent back to the browser.

# Security

Job Radar runs on your own computer and holds personal data (CV, home address, applications), so security reports
are very welcome.

## Reporting a vulnerability

**Please don't open a public issue.** Use the private [security advisory form](../../security/advisories/new).
You'll get an answer within a week; the fix comes out as a new version, with credit to you if you wish.

## How it protects itself

- **From the network.** It answers only this computer. Opened to the home network (`HOST=0.0.0.0`) it doesn't start
  without `UI_PASSWORD`, and wrong passwords lock out whoever tries them, after 5 from one address or 50 from all
  the other devices.
- **Between people at home.** With `AUTH_MODE=household` each person signs in and reaches only their own profiles;
  someone else's answer 404. One check covers every route (`tenancy.ts`), and a test calls them all as another
  person. PINs are kept as argon2id hashes, sessions as hashes of a random token.
- **From other websites.** The server checks the name it was called by and where each change comes from, and a
  strict Content-Security-Policy lets the page load only this server's files.
- **From the postings.** The pages they link are fetched only from public addresses, checked at every redirect and
  on the connection itself, so a posting can't reach your home network. They are read in a process of their own, with
  no keys and no database, stopped after 20 seconds or 512 MB: a page built to block or crash the server stops only
  that.
- **Keys** never go back to the browser. A profile's key for an AI on the internet is encrypted (AES-256-GCM) with
  a key file that isn't in the database or its copies.
- **Updates.** The desktop app installs one only when you press «Aggiorna ora», and only if it is signed with the
  project's key.
- **This repository.** CI refuses private folders, keys and tokens. Changes to workflows, dependencies, Docker and
  the access code are flagged for a line-by-line review.

The details are in the comments of `access.ts`, `auth.ts`, `tenancy.ts`, `net.ts` and `pages.ts`, in
`apps/server/src`.

## What it doesn't protect from

- **Others on your Wi-Fi**, with `HOST=0.0.0.0`: it is plain HTTP, so they can read the password and the pages. Use
  [Tailscale](docs/install.md#from-a-phone) instead, and never open a port on the router.
- **Other accounts of the same computer**, with Docker: they open Job Radar without the password. Turn on
  `AUTH_MODE=household` with PINs. In the desktop app only its own window opens without one.
- **Someone at home who knows the password** and tries a PIN slowly: 4 to 8 digits tell people apart, no more.
- **Whoever can read your files**: the database, its copies and the CVs aren't encrypted on the disk.

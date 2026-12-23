# Security

Job Radar runs on your own computer and holds personal data (CV, home address, job history), so
security reports are very welcome.

## Reporting a vulnerability

Please **don't open a public issue**. Use GitHub's private
[security advisory form](../../security/advisories/new) for this repository instead. You'll get an
answer within a week; fixes are released as a new version and credited if you wish.

## Scope and design

- The web UI listens on `127.0.0.1` by default. With `HOST=0.0.0.0` other devices on the network
  must use `UI_PASSWORD` (HTTP Basic, with a lockout after repeated wrong passwords); without one the app
  doesn't start, and `scripts/start.sh` stops before starting anything. A password shorter than 10 characters
  still lets it start (a household may already use it), but the log warns and Stato asks for a longer one. Wrong
  passwords lock out the address after 5 in 10 minutes, every proxied request after 20, and every other device
  after 50, whatever addresses a guesser uses; this computer is never locked out.
- Every account of the computer reaches `127.0.0.1`. With Docker or the repository, on a computer shared by
  several accounts, any of them opens Job Radar without the password (with `AUTH_MODE=household`, as any person
  who has no PIN): use household sign-in with PINs there, or keep Job Radar on a computer of your own. The desktop
  app closes this gap (#168): its shell makes a 256-bit secret at each launch and passes it to the server in its
  environment (readable only by the same account), and opens its window at `/?local=<secret>`; the server answers
  with an `HttpOnly`, `SameSite=Strict` cookie and sends the window on to the address without it. Only a request
  with that cookie counts as this computer, so a browser on the same computer, from any account, needs
  `UI_PASSWORD` like another device. The script also refuses to run as
  root, and the containers run as the user who installed Job Radar, without Linux capabilities.
- `HOST=0.0.0.0` serves plain HTTP on every network of the computer, VPN tunnels included: on the Wi-Fi the
  password and the pages can be read by others there, and Impostazioni → Dal telefono says so (its addresses
  leave out VPN tunnels and container bridges). The recommended way from a phone is `tailscale serve` (HTTPS,
  only your own devices) with `HOST=127.0.0.1`. Never forward a router port to Job Radar.
- Sign-in at home (`AUTH_MODE=household`, off by default): every API call but the sign-in screen's needs a
  session. From other devices the household's password is checked at sign-in (in the request body, not HTTP
  Basic), then the person's PIN; an admin without a PIN is signed in only from this computer (checked at every
  request, so also after being made admin or removing the PIN). The gate decides on the route a request reaches
  (method and pattern), never on its address as written. PINs are stored as
  argon2id hashes (19 MiB, 2 passes, 16-byte salt), sessions as the SHA-256 of a 256-bit random token held in an
  `HttpOnly`, `SameSite=Strict` cookie (`__Host-` and `Secure` through HTTPS). Sessions last 60 days after their
  last use and end on «Esci», on a PIN change (the person's other devices), when an admin takes a PIN away and
  when the person is removed. Wrong passwords and PINs count towards the same per-address lockout, and wrong PINs
  from other devices also per person (10, from any address; this computer keeps its own count, so it can't be
  locked out from elsewhere). Members can't reach Impostazioni, the AI models, searching the sources, or
  «Persone». Each person reaches only their own profiles (admins also the ones that are nobody's): every route
  that names a profile, in its path, query or body, answers 404 for someone else's (`tenancy.ts`, one check for
  the whole app, and a test that calls every route as another person); lists and live events are filtered the
  same way, and a live stream closes when its session ends. Of the Telegram chats the bot has seen, a member
  gets the channels and groups and only their own profile's private chat (a private chat's title is a name). PINs of 4-8
  digits are short on purpose: they tell people apart inside a home, behind the household's password, and are
  not meant to stop someone who already knows it from trying them slowly.
- Writes require a JSON body and a matching `Origin`; the `Host` header is checked against the
  names of this machine (DNS rebinding).
- The desktop app updates itself only when «Aggiorna ora» is pressed (by an admin, with sign-in at home), from an
  address built into it (the latest release's `latest.json` on GitHub), and installs a package only if its
  signature matches the project's public key, also built in (`tauri.conf.json`); the signature also names the
  version, so an older package can't be passed off as a newer one. The private key is a secret of the release
  workflow, used only to build a release.
- Only this computer's own browser skips the password: a request from loopback that asks for a loopback name
  (127.0.0.1, localhost) without proxy headers (with the desktop app, only its window: see above). A forwarder on the same machine (`tailscale serve`, nginx,
  socat, an SSH tunnel) needs the password whether or not it adds `X-Forwarded-For`, `Forwarded`, `Via`…,
  because it asks for another name. The lockout of proxied requests keys on the address the nearest proxy
  added, with a shared cap of 20 wrong passwords. There is no `trustProxy`.
- Pages named by postings are fetched only from public addresses (IPv4 and every IPv6 form of a private one
  are refused), on standard ports, with every redirect checked again. The address is checked on the answer
  the connection actually uses, so a name that changes to a private address after the first check (DNS
  rebinding) is refused too. A page built to keep the server busy (nested without end, or with tens of
  thousands of elements in one row) is not searched.
- A strict Content-Security-Policy: the page loads only this server's scripts, styles, images and calls.
- Contributions: CI refuses private folders, keys and tokens (`scripts/check-safety.mjs`, also a pre-commit
  hook that checks the local profiles' names and address); pull requests that touch workflows, dependencies,
  Docker or the access code are flagged for a careful review.
- Keys set in the app are stored in the local database and never sent back to the browser. A profile's key for an
  AI on the internet is also sealed (AES-256-GCM) by a key file in `private/`, so the database and its copies hold
  it only encrypted; it is opened only for a request (no client keeps it), checked once with the provider, and
  deleted when the profile goes back to the local AI or is given to another person.

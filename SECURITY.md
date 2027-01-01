# Security

Please report vulnerabilities privately through GitHub's security advisories for this
repository instead of opening a public issue.

Things worth knowing:

- **Whoever has the address of a wallpaper sees it.** The token of the engine and the view
  key of the edge server are part of the address, because the shortcut can only carry an
  address. Do not draw anything you would not want on a locked screen.
- **The engine speaks plain HTTP.** Keep it inside your network or VPN, or behind a proxy
  with HTTPS. Turn off the access log of that proxy, or the addresses end up in it.
- **Scenes are code.** They run in Chromium without network, without files outside their
  folder and without the variables of the server, but a scene from someone else deserves
  the same care as any other program. Do not combine one with `UNDERSKY_SANDBOX=off`.
- **The edge server is meant to face the internet.** Publishing needs its own key, pairing
  a phone needs a code that lasts ten minutes and five attempts, and push addresses are only
  accepted if they are Apple's. The push itself carries no data, only a short identifier.
- Keys go in environment variables. `config.yaml`, `.env` and the state of the edge server
  are ignored by git.

Fixes are made on the latest version.

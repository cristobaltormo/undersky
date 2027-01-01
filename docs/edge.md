# The edge server

`undersky-edge` is a separate small server that needs less than 100 MB of memory. It keeps the last pictures of one wallpaper, sends the push to your iPhone and expects a heartbeat from the engine every 20 seconds. After 90 seconds of silence it switches to the "no contact" pictures and tells the phone by itself. For that it has to live **outside your house**, on any small server with HTTPS.

From the phone, a dead server, a power cut and a broken internet line look the same. The eclipse means "no news from home", nothing more precise.

## Setting it up

```sh
npx undersky-edge serve --state edge-state --contact https://your-site.example
```

In another terminal, in the same folder:

```sh
npx undersky-edge keys --state edge-state
npx undersky-edge pair --state edge-state
```

- `--contact` is an `https:` or `mailto:` address of yours. Apple's push service receives it, as the Web Push standard asks.
- `keys` prints two keys. `view` goes in the address, `https://edge.example/<view>/`, and only lets you see the pictures. `publish` belongs to the engine.
- `pair` prints a code that works once, for ten minutes and five attempts, to register the iPhone from the web app. There is one phone per edge server, and a new pairing replaces it.
- `--base /sky` serves everything under that path, to share a domain. Then `edge.url` is `https://edge.example/sky`, and the proxy has to accept large requests at `/sky/publish`.

With Docker:

```sh
export EDGE_CONTACT=https://your-site.example
docker compose -f deploy/compose.edge.yaml up -d
docker compose -f deploy/compose.edge.yaml exec edge node dist/src/edge-cli.js keys --state /state
docker compose -f deploy/compose.edge.yaml exec edge node dist/src/edge-cli.js pair --state /state
```

[`deploy/undersky-edge.service`](../deploy/undersky-edge.service) is an example for systemd. Put your address in `--contact`, and use the state of the service, or you would create other keys:

```sh
sudo -u undersky node dist/src/edge-cli.js keys --state /var/lib/undersky
sudo -u undersky node dist/src/edge-cli.js pair --state /var/lib/undersky
```

The edge server only needs `web-push`, not Chromium: `node deploy/edge-modules.mjs` lists the folders of `node_modules` to copy next to `dist`, `app` and `package.json`.

It speaks plain HTTP, so put it behind a proxy with HTTPS, which Web Push requires. [`deploy/nginx.conf`](../deploy/nginx.conf) is an example.

## Connecting the engine

```yaml
edge:
  url: https://edge.example
  key: ${UNDERSKY_EDGE_KEY}
  wallpaper: homelab
```

Put the `publish` key in the `.env` of the engine, as `UNDERSKY_EDGE_KEY`.

- Pictures travel as JPEG at quality 98, about 0.6 MB each.
- Changes in a row are grouped: one push every 30 seconds at most, always with the last picture. If it goes back to the one the phone already has, there is none.
- On every heartbeat the edge server answers which pictures it has, and the engine sends what is missing. You can move it or empty its pictures without doing anything else.
- If the shortcut does not ask for every picture in two minutes, the phone is told once more.
- The engine stops its heartbeat when it can no longer read the data, and ten minutes after it stops being able to draw. Together with `maxAge`, this keeps an old picture from looking current.

The "no contact" picture comes from scenes with `"offline": true`; of the built-in ones, `homelab`. With the others the last picture stays. When you change `wallpaper` or its `variants`, the pictures that are no longer used are removed from the edge server.

## What to back up

The `--state` folder. Three files are the relationship with your phone:

- Without `phone.json` you have to register the phone again, with `pair` and the code.
- Without `vapid.json` you have to open the web app once, so it subscribes with the new key.
- Without `keys.json` the address changes, so the web app and the shortcut have to be made again.

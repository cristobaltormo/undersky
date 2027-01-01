<div align="center">

<img src="app/icon.png" alt="" width="84">

# undersky

**iPhone wallpapers that redraw themselves from your own data.**

Your calendar, your homelab, the days left in the year, or anything you can draw with HTML. Your server watches the data, redraws only what changed and tells the iPhone, and a shortcut sets the new picture. Nothing to open and nothing to tap. Self-hosted, with no account to create.

[![CI](https://github.com/cristobaltormo/undersky/actions/workflows/ci.yml/badge.svg)](https://github.com/cristobaltormo/undersky/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Node](https://img.shields.io/badge/node-20_or_later-3c873a.svg)](https://nodejs.org)

[Quick start](#quick-start) · [On the iPhone](#on-the-iphone) · [Scenes](#scenes) · [Documentation](#documentation) · [Español](README.es.md)

<br>

<img src="docs/images/scenes.webp" alt="Four wallpapers: a homelab as a solar system, the same one in eclipse when home goes silent, a calendar with the next events, and a dot for every day of the year" width="100%">

</div>

<br>

## What it does

- **Changes when your data does.** The server compares what a wallpaper can see and draws only when it is different. The phone never polls.
- **Quick and invisible.** On iOS 27, a small web app on your Home Screen receives a push and that runs the shortcut, also with the phone locked and away from home. In our tests the phone asked for the new picture 1 to 2 seconds after the push.
- **Notices when home goes down.** An optional small server outside your house keeps the last pictures and switches to a "no contact" one if yours goes silent. It serves one wallpaper, and of the built-in scenes `homelab` has that picture.
- **Your data stays with you.** Pictures are drawn on your machine. Scenes run in an isolated browser with no network, and only receive the fields they declare.
- **Easy to extend.** A scene is a folder with a small web page. Write HTML, CSS or canvas and it becomes a wallpaper.

## What an iPhone allows

- **Automatic updates are still pictures.** A shortcut can change the wallpaper photo without asking, but it cannot give it movement.
- **Movement is set by hand.** `animate` exports a scene as video, to turn it into a Live Photo. It does not update itself.

This is a young project: the automatic update has been tested on one iPhone 17 with iOS 27.3.1, over two days. See [what has been tested](docs/iphone.md#what-has-been-tested) and what has not.

## Quick start

You need Node 20.12 or later. See a scene with sample data first:

```sh
git clone https://github.com/cristobaltormo/undersky && cd undersky
npm install && npx playwright install --with-deps chromium && npm run build
npx undersky preview calendar
```

The picture is in `output/`. To draw your own and serve them:

```sh
cp config.example.yaml config.yaml
echo "UNDERSKY_TOKEN=$(openssl rand -hex 24)" > .env
npx undersky check
npx undersky serve --host 0.0.0.0
```

Each wallpaper is now at `http://your-server:8787/<token>/<name>/lock.png` and `/home.png`. The phone has to reach that address, from your network or through a VPN. The token is part of it: whoever has it sees the picture. The server speaks plain HTTP, so do not open it to the internet without a proxy with HTTPS.

With Docker, after creating `config.yaml` and `.env`:

```sh
docker compose up -d
```

That publishes the port only on the machine itself; change it in `compose.yaml` so the phone can reach it.

[Installation](docs/installation.md) covers Docker, systemd and the edge server.

## On the iPhone

| Way | What you see | When it changes | What it needs |
|---|---|---|---|
| **[Web app](docs/iphone.md#web-app)** (recommended) | Nothing | Seconds after the server sees the change | iOS 27, a small server outside your home with a domain and HTTPS, and a Mac once to sign the shortcut |
| **[Moments of the day](docs/iphone.md#moments-of-the-day)** | Nothing | The next time you charge, arrive home, open an app... | The shortcut, and reaching your server at that moment |
| **[Push app](docs/iphone.md#push-app)** | A notification, which can be silent | Seconds after the server sees the change | iOS 27, an app such as ntfy, and reaching your server |

The server looks at addresses every `watch`, five minutes by default, and at files at once. Start with moments of the day, the easiest to set up. [The iPhone guide](docs/iphone.md) goes step by step through all three.

## Scenes

| Scene | What it draws | Data |
|---|---|---|
| `homelab` | Your server is a sun and every machine orbits it, with its state | Proxmox, or your own list |
| `calendar` | This month and what comes next | Any calendar with an ICS address (Google, iCloud, Nextcloud, Outlook), or a list |
| `progress` | One dot for every day of the year | None |

A calendar, for example:

```yaml
wallpapers:
  calendar:
    scene: calendar
    watch: 30m
    data:
      events:
        url: ${CALENDAR_URL}
        as: ics
```

`npx undersky scenes` lists every setting. [Making a scene](docs/scenes.md) shows how to write one, starting from six lines.

## Documentation

- [Installation](docs/installation.md): Node, Docker, systemd, updating
- [Configuration](docs/configuration.md): every field, data sources, calendars, Proxmox
- [On the iPhone](docs/iphone.md): the three ways, step by step, and what to check when nothing changes
- [The edge server](docs/edge.md): push, and knowing when home is down
- [Making a scene](docs/scenes.md)
- [How it works](docs/architecture.md)

## Contributing

Bug reports, scenes and results on other iPhones are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md). For vulnerabilities, [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE). Undersky is not affiliated with Apple.

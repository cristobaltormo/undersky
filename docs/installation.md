# Installation

Undersky has two parts. The **engine** reads your data and draws, and lives next to that data. The **edge server** is optional, much smaller, and lives outside your house: see [edge.md](edge.md).

## With Node

Node 20.12 or later. `ffmpeg` is only needed for `animate`.

```sh
git clone https://github.com/cristobaltormo/undersky && cd undersky
npm install
npx playwright install --with-deps chromium
npm run build
```

`--with-deps` also installs the system libraries Chromium needs, and asks for administrator rights. Inside the folder, `npx undersky <command>` runs the program; `npx undersky --help` lists everything.

## With Docker

```sh
cp config.example.yaml config.yaml
mkdir -p data
echo "UNDERSKY_TOKEN=$(openssl rand -hex 24)" > .env
docker compose up -d
docker compose logs -f
```

Add to `.env` any other variable your config uses.

- Inside the container the config is `/config/config.yaml`, and your `data` folder is `/config/data`. A data file is written as `file: data/machines.json`, and a scene of your own as `scene: ./data/my-scene`.
- `compose.yaml` only publishes the port on the machine itself. To reach it from your network, change `127.0.0.1:8787:8787` to `8787:8787`.
- Chromium keeps its sandbox thanks to `deploy/chromium-seccomp.json`, the profile [published by Playwright](https://playwright.dev/docs/docker) ([Apache-2.0](https://github.com/microsoft/playwright/blob/main/LICENSE), copied without changes): Docker's own, plus permission to create user namespaces.
- The image does not include `ffmpeg`, so `animate` has to be run outside Docker.

## As a systemd service

[`deploy/undersky.service`](../deploy/undersky.service) is an example that expects the program in `/opt/undersky`, a user called `undersky` and Chromium in a folder of its own:

```sh
sudo useradd --system --home-dir /opt/undersky --shell /usr/sbin/nologin undersky
sudo git clone https://github.com/cristobaltormo/undersky /opt/undersky
cd /opt/undersky
sudo npm install && sudo npm run build
sudo PLAYWRIGHT_BROWSERS_PATH=/opt/undersky/browsers npx playwright install --with-deps chromium
sudo install -d -o undersky output
sudo install -m 640 -g undersky config.example.yaml config.yaml
echo "UNDERSKY_TOKEN=$(openssl rand -hex 24)" | sudo install -m 640 -g undersky /dev/stdin .env
sudo install -m 644 deploy/undersky.service /etc/systemd/system/
sudo systemctl enable --now undersky
```

The service only listens on the machine itself. Without a proxy in front, add `--host 0.0.0.0` to `ExecStart` so the phone can reach it.

## If Chromium cannot start its sandbox

Some containers, and Ubuntu 23.10 or later, block the user namespaces Chromium isolates itself with. The engine says so when it draws. On Ubuntu, `sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0` allows them for every program until the next restart. `UNDERSKY_SANDBOX=off` turns the sandbox off: only do it if every scene you use is yours or one of the built-in ones.

## Updating

```sh
git pull && npm install && npx playwright install chromium && npm run build
```

Then restart the service. If you installed it as above, run these in `/opt/undersky` with `sudo`, and put `PLAYWRIGHT_BROWSERS_PATH=/opt/undersky/browsers` before `npx` so Chromium goes to the same folder. With Docker, `git pull && docker compose up -d --build`. Your config, output and edge state are not touched.

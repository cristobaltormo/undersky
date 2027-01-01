# Changelog

## 0.1.1 - 2027-01-01

Update the edge server before the engine: 0.1.0 does not understand removed pictures.

- Changing the wallpaper of the edge server, or its `variants`, no longer leaves old pictures
  there, such as the "no contact" one of the previous wallpaper.
- `undersky-edge shortcut --only lock` or `--only home`, for wallpapers with one picture.
- The web app subscribes again when the key of the edge server has changed.
- `notify` is sent even when the edge server cannot be reached.
- `edge.url` is documented as a field that accepts `${NAME}`.

## 0.1.0 - 2027-01-01

First public version.

- Three scenes: `homelab`, `calendar` and `progress`.
- Data from the config, files or addresses, as JSON, text or ICS calendars with repeated
  events and time zones.
- An engine that redraws only what changed, in an isolated Chromium, and serves it over HTTP.
- An edge server that tells the iPhone with Web Push and notices when home goes silent.
- `undersky-edge shortcut`, which writes the shortcut that sets the wallpaper.
- A Dockerfile, Compose files, and examples for systemd and nginx.

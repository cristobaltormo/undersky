# Changelog

## 0.1.0 - 2027-01-01

First public version.

- Three scenes: `homelab`, `calendar` and `progress`.
- Data from the config, files or addresses, as JSON, text or ICS calendars with repeated
  events and time zones.
- An engine that redraws only what changed, in an isolated Chromium, and serves it over HTTP.
- An edge server that tells the iPhone with Web Push and notices when home goes silent.
- `undersky-edge shortcut`, which writes the shortcut that sets the wallpaper.
- A Dockerfile, Compose files, and examples for systemd and nginx.

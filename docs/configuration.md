# Configuration

The engine reads `config.yaml`, or the file given with `--config`. `npx undersky check` validates it without drawing, and mistakes are reported with the field that has them. A `.env` file next to the config is loaded too; variables that already exist win. There are complete examples in [`config.example.yaml`](../config.example.yaml) and [`examples/`](../examples).

## Fields

| Field | Meaning | Default |
|---|---|---|
| `device` | The iPhone, as listed by `undersky devices`, or `{ width, height, scale }` in points | `iphone-17` |
| `locale` | Language of dates and numbers, like `es-ES` | `en-US` |
| `timeZone` | Like `Europe/Madrid` | The system time zone |
| `watch` | How often addresses are checked, from `10s` to `24h`. They are also checked when the hour or day of the scene changes | `5m` |
| `output` | Folder for the pictures | `output` |
| `wallpapers` | The wallpapers, by name | Required |
| `notify` | Tell a push service about changes: see [push app](iphone.md#push-app) | None |
| `edge` | The edge server: see [edge.md](edge.md) | None |

Each wallpaper has a `scene` and, optionally, `params`, `data`, `variants` (`[lock]`, `[home]` or both) and its own `device`, `locale`, `timeZone` and `watch`. Relative paths start from the folder of the config.

`npx undersky scenes` shows the params and data each scene accepts.

## Data

Each entry in `data` comes from one place:

| Source | Example |
|---|---|
| `value` | Written in the config |
| `file` | `file: machines.json` |
| `url` | `url: https://example.com/data.json`, with optional `headers` |

- `as` says how to read a file or address: `json` (default), `text` or `ics`.
- `maxAge`, only with `file`, rejects a file that has not been written for that long, like `1m`. Use it when another program writes the file, so old data is never shown as current.
- `${NAME}` is replaced by an environment variable in `url`, `headers`, `edge.url`, `edge.key` and `notify`. Keep keys in `.env` and not in the config.
- With `headers`, redirects are not followed, so a key never reaches another site.
- Answers over 5 MB, or slower than 10 seconds, are rejected and the last good picture stays.

Changes in a file are noticed at once. Changes of hour or day are followed without `watch`. To make the engine look now, from a webhook or a script:

```sh
curl -X POST http://your-server:8787/<token>/<name>/update
```

## Calendars

The `calendar` scene takes any calendar with an ICS address. Keep that address in `.env`: whoever has it can read your calendar.

```yaml
data:
  events:
    url: ${CALENDAR_URL}
    as: ics
```

- **Google Calendar:** Settings, your calendar, *Integrate calendar*, **Secret address in iCal format**.
- **iCloud:** share the calendar as *Public Calendar* and copy the link. `webcal://` works as it is.
- **Nextcloud:** share link, *Copy subscription link*.
- **Outlook:** Settings, *Shared calendars*, publish, and copy the ICS link.

Repeated events, exceptions, cancelled events and time zones are understood. Events that cannot be read are left out, and so are those that repeat every minute or second. Changes that apply to "this and all following events" are followed when the calendar splits the series in two, as Google does, but not when it marks them with `RANGE=THISANDFUTURE`. Only the title, start and end reach the scene. Each wallpaper reads one calendar.

Without a calendar, use a list of `{ title, start, end, color }`. Dates are `"2027-01-31"` or complete with time zone, and the end is not included.

## Homelab

With Proxmox, create an API token with the `PVEAuditor` role and put it in `.env`:

```sh
PROXMOX_TOKEN=user@pve!undersky=xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx
```

[`examples/proxmox.yaml`](../examples/proxmox.yaml) has the rest of the config. Proxmox uses a self-signed certificate, which Node rejects. Copy `/etc/pve/pve-root-ca.pem` from the server and tell Node about it. This variable has to exist before Node starts, so `.env` only works for it with Docker and systemd:

```sh
NODE_EXTRA_CA_CERTS=/path/to/pve-root-ca.pem npx undersky serve
```

With Docker, put the certificate in `data` and use `/config/data/pve-root-ca.pem`.

Proxmox only reports on or off. For the other states, have a program write a list like [`examples/machines.json`](../examples/machines.json):

| `kind` | What it is | How it looks |
|---|---|---|
| `host` | The server | The sun. With several, the one in the worst state counts |
| `container` | A container (default) | A comet; its size is the memory and its tail the load |
| `vm` | A virtual machine | A ringed planet |
| `station` | Another machine at home | A galaxy in the background, up to four |
| `remote` | A server elsewhere | A star of the constellation, up to six |

| `status` | Means | Looks |
|---|---|---|
| `on` | Fine | Blue; the sun, golden |
| `disk` | Disk almost full | Amber, with a closed ring |
| `busy` | Processor or memory at the limit | Violet, with sparkles |
| `failing` | On, but something fails | Red, with a broken ring or tail |
| `down` | Off when it should be on | Hollow red ring; the sun, in eclipse |
| `off` | Off on purpose | Grey and hollow |
| `unknown` | Not known | Grey, dashed |

`memory` is in GB and `load` goes from 0 to 1. Names are never drawn, and changes in `load` alone do not redraw. `params.hide` leaves machines out, by id.

## Addresses

| Address | Response |
|---|---|
| `/<token>/<name>/lock.png`, `/home.png` | The picture |
| `/<token>/<name>/version` | 12 characters that only change with the picture |
| `/<token>/<name>/update` (POST) | Check the data now |
| `/<token>/status` | When each wallpaper was drawn and its last error |
| `/health` | `ok`, without token |

If the last check failed, the previous picture is served with the header `X-Undersky-Stale: 1`.

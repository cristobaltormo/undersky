# On the iPhone

First, in Settings > Wallpaper, add a wallpaper of type **Photos**, with any photo. The shortcut replaces that photo; with a colour or emoji wallpaper it fails.

Then choose how the phone learns that there is a new picture.

## Moments of the day

The simplest. The shortcut runs with things you already do and nothing is shown. The phone has to reach your server at that moment, at home or through a VPN.

1. In Shortcuts, create a shortcut with **Get Contents of URL** and the address of your `lock.png`.
2. Add **Set Wallpaper Photo**. Choose your wallpaper and Lock Screen, and turn off **Show Preview** and **Crop to Subject**.
3. Repeat both actions with `home.png` and Home Screen, if you want it.
4. Run it once by hand and accept the permissions with **Always Allow**.
5. Choose when it runs: **Charger**, **App**, **Arrive**, **Leave**, **Sleep**...
6. In Edit > Info > Privacy, turn on **Allow Running When Locked**.

To download only when needed, start by getting `/<token>/<name>/version` and comparing it with the one saved last time.

## Web app

Quick, and with nothing on screen. A web app on your Home Screen receives the push, closes the notification at once, and that notification runs the shortcut. It needs iOS 27, [an edge server](edge.md) outside your home with a domain and HTTPS, and a computer once: any computer to read an identifier, and a Mac to sign the shortcut.

**1. Add the web app.** On the edge server, run `keys` and `pair`. In Safari, open `https://edge.example/<view>/` with your view key, tap Share and **Add to Home Screen**. Open it from the Home Screen, type the code and allow notifications.

**2. Find its identifier.** Shortcuts does not offer web apps in its list, so the shortcut has to be written with the identifier iOS gave yours. Connect the iPhone with a cable to a computer with [uv](https://docs.astral.sh/uv/), accept *Trust This Computer*, and run:

```sh
uvx pymobiledevice3 springboard state get | grep -B3 -A3 Undersky
```

`displayIdentifier` has 32 letters and numbers. [pymobiledevice3](https://github.com/doronz88/pymobiledevice3) is a separate open source project, and this command only reads the layout of your Home Screen.

**3. Write and sign the shortcut.**

```sh
npx undersky-edge shortcut https://edge.example/<view>/ <displayIdentifier>
shortcuts sign --mode people-who-know-me --input undersky-unsigned.shortcut --output Undersky.shortcut
```

If the wallpaper has only one of the two pictures in `variants`, add `--only lock` or `--only home` to the first command, or the shortcut stops at the one that does not exist.

The first command works anywhere. The second needs a Mac with the same Apple Account as the iPhone. That mode signs on your Mac; `anyone` sends the file to Apple.

**4. Put it on the iPhone.** Send it with AirDrop and add it. In each **Set Wallpaper Photo** action, choose your wallpaper. In the automation of the shortcut, turn on **Enabled**: it arrives turned off.

**5. Run it once by hand.** iOS asks for permission to connect to your server. Until you accept, the shortcut stops there without saying anything.

**6. Hide the notifications.** In Settings > Notifications > Undersky, keep **Allow Notifications** on and turn off Lock Screen, Notification Center and Banners. The shortcut still runs, and nothing is stored.

If it only works with the phone unlocked, look for **Allow Running When Locked** in Edit > Info > Privacy.

If you delete the web app and add it again, its identifier changes: repeat steps 2 to 5.

## Push app

On iOS 27, **Automation > Notification** runs the shortcut from *Moments of the day* when an app notifies, with a text filter if you use that app for other things. In the config:

```yaml
notify:
  url: https://ntfy.example/${NTFY_TOPIC}
  body: "{name}"
  pause: 5m
```

- If you host ntfy yourself, set its `upstream-base-url` to `https://ntfy.sh`, or the iPhone does not get notifications at once. Your server then asks ntfy.sh to wake the phone, without sending it the text.
- Any service that accepts a POST and has an iPhone app will do: ntfy, Pushcut, Bark... It also takes `headers`. `{name}` is the wallpaper. That text is all that leaves your server.
- `pause` is the shortest time between two notifications of a wallpaper. Changes in between become one.
- If the picture is the same there is no notification. If sending it fails, it is sent again a minute later.

## Nothing changes?

1. Run the shortcut by hand. If that fails, the problem is the shortcut or the connection, not the notification.
2. Look at `/<token>/status`: it has the last error of each wallpaper.
3. With the web app, look at the log of the edge server. `phone told` means Apple accepted the push. `lock served to the shortcut` means the shortcut ran. If the first appears without the second, check **Allow Notifications**, the **Enabled** switch and the identifier.
4. `the phone is no longer subscribed` means you have to open the web app once.
5. If the wallpaper looks zoomed in, turn off **Show Preview** and **Crop to Subject**, and check `device` in the config.

## Live Photo

```sh
npx undersky build homelab
npx undersky animate homelab homelab.mp4
```

Download the still picture from `/<token>/homelab/lock.png`, or copy `output/homelab/lock-….png` as `lock.png`. Then, on a Mac:

```sh
swiftc tools/livephoto.swift -o livephoto
./livephoto lock.png homelab.mp4 Homelab.HEIC Homelab.MOV
```

Import both files together into Photos and choose the result as wallpaper by hand.

## What has been tested

On one iPhone 17 with iOS 27.3.1, between December 31, 2026 and January 1, 2027:

| | |
|---|---|
| Web app, locked, on Wi-Fi and on mobile data | Works. The first picture is requested 1 to 2 s after the push, the second within 6 s. Pushes sent seconds apart take longer |
| Notifications hidden as in step 6 | Works, and none is left behind |
| Switching to the picture without contact and back | Works |
| A shortcut written by `undersky-edge shortcut` | Works: signed on macOS 27.3.1, imported, wallpaper chosen as in step 4, and it ran by itself on the next two changes, 1 s after the push |
| Reading the identifier over a cable | The same tool was used over Wi-Fi; the command above has not been tried over a cable |
| Moments of the day, and push apps | Not tested over days of use |
| The Live Photo as a moving wallpaper | macOS accepts it as valid; not tried on a phone |
| iOS 26 or earlier, other iPhones | Not tested |

If you try one of these, [tell us how it went](https://github.com/cristobaltormo/undersky/issues).

## What does not work

- **An app that changes the wallpaper:** iOS has no public way to do it.
- **Device management (MDM):** Apple has a command for it, only on supervised iPhones, and supervising one normally means erasing it.

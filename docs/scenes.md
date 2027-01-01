# Making a scene

    my-scene/
      scene.json    title, settings and the data it needs
      scene.js      export default function (stage, context) { ... }
      scene.css     optional
      sample.json   optional, { now, data } to try it with preview

The shortest useful `scene.js`:

```js
export default function (stage, { data, safe }) {
  const text = document.createElement("h1");
  text.textContent = data.quote.text;
  text.style.cssText = `position:absolute; top:${safe.top}px; left:24px; right:24px; color:#fff`;
  stage.append(text);
}
```

Its `scene.json`:

```json
{
  "title": "Quote",
  "data": { "quote": { "description": "{ text }", "required": true, "pick": ["text"] } }
}
```

And its `sample.json`:

```json
{ "data": { "quote": { "text": "Look up" } } }
```

See it with `npx undersky preview ./my-scene`, and use it in the config with its path: `scene: ./my-scene`.

## scene.json

| Field | Meaning |
|---|---|
| `title`, `description` | What `undersky scenes` shows |
| `clock` | How often time changes the scene: `none` (default), `minute`, `hour` or `day`. With `none`, `now` is always January 1, 2000 |
| `duration` | Seconds of animation, up to 10 |
| `still` | Which moment is the still picture, from 0 to 1. Default: 1, the end |
| `offline` | `true` if the scene also draws the "no contact" picture |
| `params` | Settings: each with `type`, `default` and `description` |
| `data` | Data: each with `description` and, optionally, `required`, `pick` and `quiet` |

- Param types are `string`, `number` (`min`, `max`), `boolean`, `color`, `date`, `choice` (`choices`) and `list`.
- `pick` lists the only fields the scene receives, at any depth, including those that contain others. A change in any other field does not redraw.
- `quiet` lists fields the scene receives but that do not redraw by themselves, such as the load of a processor.

## The context

| Field | Meaning |
|---|---|
| `variant` | `lock` or `home` |
| `offline` | Whether to draw the "no contact" picture |
| `params`, `data` | Already validated and filtered |
| `now` | The time, rounded to `clock`. With `day`, noon |
| `state` | What the scene returned in `state` last time, or `null` |
| `locale`, `timeZone`, `device` | From the config |
| `safe` | Margins that leave room for the clock and the buttons. They are approximate |

In CSS there are `--safe-top`, `--safe-right`, `--safe-bottom`, `--safe-left`, and `data-variant` on `<html>`. The Inter font is available as `Inter Variable`.

## What it can return

```js
return {
  state: { seen: 3 },
  frame(t) { text.style.opacity = t; },
};
```

- `frame(t)` is called with the moment of the animation, from 0 to 1, and can be asynchronous. CSS animations follow `t` too. Without `duration` they are shown finished. Try a moment with `--at 0.3`.
- `state` is kept until the next drawing, up to 256 KB. `homelab` uses it so machines keep their place.

## Rules

- **The same input gives the same picture.** `Date` and `Math.random` are fixed, except inside a Worker.
- **There is no network**, and no files outside the folder of the scene. Data is brought by the engine, which has the keys.
- **There are 20 seconds** to draw. If a scene fails or hangs, the last good picture stays and the error is in `/status`.
- The folder can be up to 50 MB and cannot contain links.

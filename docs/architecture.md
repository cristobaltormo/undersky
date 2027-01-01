# How it works

```mermaid
flowchart LR
  data[Your data] --> engine
  subgraph home[At home]
    engine[Engine] --> chromium[Chromium, isolated]
  end
  engine -- pictures and heartbeat --> edge[Edge server, outside]
  edge -- Web Push --> app[Web app on the iPhone]
  app -- notification --> shortcut[Shortcut]
  shortcut -- downloads --> edge
```

On every check the engine collects the data and computes a fingerprint of what the scene can see: its fields, its settings, the rounded time and the code of the scene. If it is the same, nothing happens. If it is different it opens Chromium, draws, replaces the picture in one step and closes the browser after 30 seconds.

- **If something fails**, the last good picture stays. A scene that fails is tried again after a minute, then two, four and so on.
- **The same input gives the same picture.** Time and chance are fixed and Chromium draws in software, so a picture only changes when its content does.
- **Scenes are isolated.** They have no network, see only their own folder, receive only the fields they declare and run in a browser without the variables of the server. They are still code running on your machine: look at what you install, and keep Playwright up to date.

## The code

| File | What it does |
|---|---|
| `src/config.ts`, `params.ts`, `devices.ts` | Read and validate the config |
| `src/scene.ts` | Load a scene and its manifest |
| `src/source.ts`, `ics*.ts` | Bring the data, and read calendars in a thread of their own |
| `src/clock.ts` | Time in every time zone |
| `src/renderer.ts`, `runner/` | Draw in an isolated Chromium |
| `src/engine.ts` | Decide whether to draw, and publish |
| `src/watcher.ts` | Watch the data and tell the phone |
| `src/publisher.ts` | Send the pictures and the heartbeat to the edge server |
| `src/server.ts`, `cli.ts`, `video.ts` | HTTP, commands and video |
| `src/edge.ts`, `edge-cli.ts`, `app/` | The edge server and the web app |
| `src/shortcut.ts` | Write the shortcut |

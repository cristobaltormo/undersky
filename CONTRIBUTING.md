# Contributing

Bug reports and pull requests are welcome. So are results from other iPhones and
iOS versions: the table in [docs/iphone.md](docs/iphone.md#what-has-been-tested)
says what is missing. For anything bigger than a fix, open an issue first so we can
agree on the approach.

## Building and testing

```
npm install
npx playwright install --with-deps chromium
npm test
```

Node 20.12 or later. The tests use local servers and a real Chromium, and need no other
network. If your system does not let Chromium start its sandbox, run them with
`UNDERSKY_SANDBOX=off`. A change is not done until `npm test` passes.

If you change a built-in scene, `node tools/images.mjs` redraws the pictures of the README.

## Scenes

[docs/scenes.md](docs/scenes.md) explains how to write one. A scene to be included here
needs a `sample.json` with invented data, has to look right on the smallest and the
largest iPhone (`--device iphone-se` and `--device iphone-17-pro-max`), and must not
show names or addresses that someone could read over your shoulder.

## Style

The code has no comments: names and small functions carry the meaning, and the
reasons for a decision go in the docs. Keep messages shown to users short and say what
to do next. No emojis anywhere.

## Pull requests

The GitHub repository is a mirror of the one this project is developed in, so a commit
made directly on GitHub is overwritten by the next sync. Pull requests are still
welcome: they are reviewed on GitHub, applied to the main repository with your authorship
kept, and closed with a note saying which commit contains the change.

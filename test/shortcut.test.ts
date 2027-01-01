import assert from "node:assert/strict";
import { test } from "node:test";
import { buildShortcut } from "../src/shortcut.js";

const ADDRESS = "https://edge.example/sky/abcdefghijklmnopqrstuvwx";
const ID = "0123456789ABCDEF0123456789ABCDEF";

test("the shortcut downloads and sets both pictures when the web app notifies", () => {
  const shortcut = buildShortcut(`${ADDRESS}/`, ID.toLowerCase());
  assert.ok(shortcut.includes(`<string>com.apple.WebKit.PushBundle.${ID}</string>`));
  for (const [picture, place] of [["lock", "Lock Screen"], ["home", "Home Screen"]]) {
    assert.ok(shortcut.includes(`<string>${ADDRESS}/${picture}</string>`));
    assert.ok(shortcut.includes(`<array><string>${place}</string></array>`));
  }
  assert.equal(buildShortcut(ADDRESS, `com.apple.WebKit.PushBundle.${ID}`), shortcut);
});

test("the shortcut can carry only one of the pictures", () => {
  const shortcut = buildShortcut(ADDRESS, ID, ["home"]);
  assert.ok(shortcut.includes(`<string>${ADDRESS}/home</string>`));
  assert.ok(!shortcut.includes(`${ADDRESS}/lock`) && !shortcut.includes("Lock Screen"));
});

test("wrong addresses and identifiers are refused", () => {
  for (const address of ["edge.example", "http://edge.example/abcdefghijklmnopqrstuvwx", "https://edge.example/", `${ADDRESS}?a=<b>`, `${ADDRESS}/lock`, ADDRESS.replace("//", "//me:secret@")]) assert.throws(() => buildShortcut(address, ID), /address/, address);
  for (const id of ["", "com.apple.mobilesafari", ID.slice(1), `${ID}</string>`]) assert.throws(() => buildShortcut(ADDRESS, id), /identifier/, id);
});

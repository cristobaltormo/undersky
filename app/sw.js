const pause = (ms) => new Promise((done) => setTimeout(done, ms));

async function clear() {
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const open = await self.registration.getNotifications();
    if (!open.length) return;
    for (const notification of open) notification.close();
    await pause(400);
  }
}

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim().then(clear)));
self.addEventListener("push", (event) => {
  event.waitUntil((async () => {
    const { id } = event.data.json();
    await self.registration.showNotification("Undersky", { body: "update", tag: id, silent: true });
    await clear();
    await self.registration.update().catch(() => {});
  })());
});

const status = document.querySelector("#status");
const form = document.querySelector("#pair");
const code = document.querySelector("#code");
const say = (text) => { status.textContent = text; };
const STORE = "undersky-device";

function bytes(text) {
  const raw = atob(text.replaceAll("-", "+").replaceAll("_", "/"));
  return Uint8Array.from(raw, (letter) => letter.charCodeAt(0));
}

async function subscribe(proof) {
  const registration = await navigator.serviceWorker.ready;
  const key = bytes(await (await fetch("key")).text());
  let subscription = await registration.pushManager.getSubscription();
  const used = subscription?.options?.applicationServerKey;
  if (used && String(new Uint8Array(used)) !== String(key)) {
    await subscription.unsubscribe();
    subscription = null;
  }
  subscription ??= await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  const answer = await fetch("subscribe", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...proof, subscription }) });
  if (!answer.ok) throw new Error((await answer.text()).trim());
  localStorage.setItem(STORE, (await answer.json()).device);
  form.hidden = true;
  say("Connected");
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  try {
    if ((await Notification.requestPermission()) !== "granted") return say("Permission denied");
    await subscribe({ code: code.value.trim() });
  } catch (error) {
    say(error.message);
  }
});

if (!("serviceWorker" in navigator)) {
  say("Not supported here");
} else {
  await navigator.serviceWorker.register("sw.js", { scope: "./", updateViaCache: "none" });
  const device = localStorage.getItem(STORE);
  if (!("Notification" in window && "PushManager" in window)) say("Add this page to the Home Screen and open it from there");
  else if (device && Notification.permission === "granted") await subscribe({ device }).catch((error) => { form.hidden = false; say(error.message); });
  else {
    form.hidden = false;
    say("Type the code of your server");
  }
}

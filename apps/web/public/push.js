// The notifications button (src/components/Push.astro). Nothing is asked before it is pressed.
(() => {
  const box = document.querySelector('[data-push]');
  if (!box || !('serviceWorker' in navigator) || !('PushManager' in window)) return;
  const button = box.querySelector('[data-push-button]');
  const label = box.querySelector('[data-push-label]');
  const status = box.querySelector('[data-push-status]');
  let on = false;

  const show = (isOn, words) => {
    on = isOn;
    label.textContent = isOn ? 'Turn notifications off' : 'Notify me in this browser';
    if (words) status.textContent = words;
  };
  const send = async (path, data) => {
    const answer = await fetch(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(data),
    });
    if (!answer.ok) throw new Error(`status ${answer.status}`);
  };
  const keyBytes = (key) =>
    Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

  const turnOn = async () => {
    if ((await Notification.requestPermission()) !== 'granted') {
      show(false, 'Your browser is set to refuse them. You can change that in its settings.');
      return;
    }
    await navigator.serviceWorker.register('/sw.js');
    const worker = await navigator.serviceWorker.ready;
    const subscription = await worker.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: keyBytes(box.dataset.push),
    });
    try {
      await send('/api/v1/push/subscribe/', subscription.toJSON());
    } catch (error) {
      // Not kept on our side, so not left on in the browser either.
      await subscription.unsubscribe();
      throw error;
    }
    show(true, 'Notifications are on in this browser.');
  };
  const turnOff = async () => {
    const worker = await navigator.serviceWorker.ready;
    const subscription = await worker.pushManager.getSubscription();
    if (subscription) {
      const { endpoint } = subscription;
      await subscription.unsubscribe();
      await send('/api/v1/push/unsubscribe/', { endpoint });
    }
    show(false, 'Notifications are off.');
  };

  button.addEventListener('click', async () => {
    button.disabled = true;
    try {
      await (on ? turnOff() : turnOn());
    } catch {
      status.textContent = 'That did not work. Try again later.';
    }
    button.disabled = false;
  });

  navigator.serviceWorker
    .getRegistration('/')
    .then((worker) => worker?.pushManager.getSubscription())
    .then((subscription) => {
      if (subscription) show(true, 'Notifications are on in this browser.');
    })
    .catch(() => {})
    .finally(() => {
      box.hidden = false;
    });
})();

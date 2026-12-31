/** What time it is where the owner lives, in the foot. It says nothing until this runs. */
const clock = document.querySelector<HTMLElement>('[data-clock]');
if (clock) {
  const words = clock.querySelector('time')!;
  const read = new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    weekday: 'long',
    timeZone: clock.dataset.clock,
  });
  const tell = () => (words.textContent = read.format());
  tell();
  clock.hidden = false;
  setInterval(tell, 20_000);
}

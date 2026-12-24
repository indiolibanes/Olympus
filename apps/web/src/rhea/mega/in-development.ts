const lines = [
  'sophia@lab:~$ npm run mega',
  '✓ cadeado desenhado',
  '✓ café reabastecido',
  '… ensinando as pastas a carregar',
  '✗ 1 bug fugiu para debaixo do caderno',
  '✓ bug capturado com carinho',
];

const sophia = document.querySelector<HTMLButtonElement>('.mega-soon__sophia');
const log = document.getElementById('mega-soon-log');
let next = 0;

sophia?.addEventListener('click', () => {
  if (log) log.textContent = lines[next++ % lines.length] ?? '';
  const stage = sophia.parentElement;
  if (!stage) return;
  stage.classList.remove('is-cheering');
  // Reading the width restarts the burst when she is tapped again.
  void stage.offsetWidth;
  stage.classList.add('is-cheering');
});

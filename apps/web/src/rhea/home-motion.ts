// Motion of the public welcome pages (Olympus and RHEA): sections rise into view,
// cards lean towards the pointer and, when the language changes, the text comes
// apart into atoms. Nothing moves for people who ask for reduced motion.

const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const blocks = '.welcome h2, .home-module, .home-principle-list > li, .home-assistants, .home-footer';
const texts = '.welcome h1, .welcome h2, .welcome h3, .welcome p, .home-module, .home-actions > a';
const atomLife = 1100;

let cloud: HTMLCanvasElement | undefined;

type Atom = { x: number; y: number; dx: number; dy: number; size: number; accent: boolean; orbit: boolean; turn: number };

function atomsFrom(boxes: DOMRect[]): Atom[] {
  const area = boxes.reduce((sum, box) => sum + box.width * box.height, 0);
  const atoms: Atom[] = [];
  for (const box of boxes) {
    const count = Math.max(8, Math.round(900 * box.width * box.height / area));
    for (let i = 0; i < count; i++) {
      const x = box.left + Math.random() * box.width;
      const y = box.top + Math.random() * box.height;
      const angle = Math.atan2(y - box.top - box.height / 2, x - box.left - box.width / 2) + Math.random() - .5;
      const speed = 60 + Math.random() * 260;
      atoms.push({
        x, y, dx: Math.cos(angle) * speed, dy: Math.sin(angle) * speed, size: 1 + Math.random() * 2.2,
        accent: Math.random() > .25, orbit: i % 9 === 0, turn: Math.random() * 6.3,
      });
    }
  }
  return atoms;
}

/** Call before the words change, so the atoms leave from where they were. */
export function scatter(): void {
  if (!document.querySelector('.welcome') || calm()) return;
  cloud?.remove();
  const visible = [...document.querySelectorAll('.welcome h1, .welcome h3, .welcome p, .welcome img, .home-actions > a')]
    .map(node => node.getBoundingClientRect())
    .filter(box => box.width && box.height && box.bottom > 0 && box.top < innerHeight);
  const canvas = document.createElement('canvas');
  const paint = canvas.getContext('2d');
  if (!paint || !visible.length) return;
  cloud = canvas;
  const scale = Math.min(devicePixelRatio || 1, 2);
  canvas.className = 'home-atoms';
  canvas.setAttribute('aria-hidden', 'true');
  canvas.width = innerWidth * scale;
  canvas.height = innerHeight * scale;
  paint.scale(scale, scale);
  const accent = getComputedStyle(document.documentElement).getPropertyValue('--color-accent').trim() || '#e9c75b';
  const atoms = atomsFrom(visible);
  const start = performance.now();
  const frame = (now: number) => {
    const t = Math.max(0, now - start) / 1000;
    const life = 1 - t / (atomLife / 1000);
    paint.clearRect(0, 0, innerWidth, innerHeight);
    if (life <= 0 || canvas !== cloud) { canvas.remove(); return; }
    const drift = (1 - Math.exp(-3 * t)) / 3;
    paint.globalAlpha = life;
    for (const atom of atoms) {
      const x = atom.x + atom.dx * drift;
      const y = atom.y + atom.dy * drift + 40 * t * t;
      paint.fillStyle = paint.strokeStyle = atom.accent ? accent : '#fff';
      paint.beginPath();
      paint.arc(x, y, atom.size, 0, 6.3);
      paint.fill();
      if (!atom.orbit) continue;
      paint.beginPath();
      paint.ellipse(x, y, atom.size * 4, atom.size * 1.6, atom.turn + t * 5, 0, 6.3);
      paint.stroke();
    }
    requestAnimationFrame(frame);
  };
  document.body.append(canvas);
  frame(start);
}

/** Lets the new words form while the atoms of the old ones fly away. */
export function gather(): void {
  if (calm()) return;
  for (const node of document.querySelectorAll(texts)) {
    node.animate?.(
      [{ opacity: 0, filter: 'blur(6px)' }, { opacity: 1, filter: 'blur(0)' }],
      { duration: 700, delay: 180, easing: 'ease-out', fill: 'backwards' });
  }
}

function lean(card: HTMLElement) {
  card.addEventListener('pointermove', event => {
    if (event.pointerType !== 'mouse') return;
    const box = card.getBoundingClientRect();
    const x = (event.clientX - box.left) / box.width;
    const y = (event.clientY - box.top) / box.height;
    card.style.setProperty('--x', `${x * 100}%`);
    card.style.setProperty('--y', `${y * 100}%`);
    card.style.setProperty('--tilt-x', `${(.5 - y) * 6}deg`);
    card.style.setProperty('--tilt-y', `${(x - .5) * 6}deg`);
  });
  card.addEventListener('pointerleave', () => {
    card.style.removeProperty('--tilt-x');
    card.style.removeProperty('--tilt-y');
  });
}

export function mountHomeMotion(): void {
  if (!document.querySelector('.welcome') || calm()) return;
  for (const card of document.querySelectorAll<HTMLElement>('.home-module')) lean(card);
  if (!('IntersectionObserver' in window)) return;
  const seen = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      entry.target.classList.add('in');
      seen.unobserve(entry.target);
    }
  }, { threshold: .15 });
  document.querySelectorAll<HTMLElement>(blocks).forEach((node, index) => {
    // What is already on screen stays put; only what is further down rises later.
    if (node.getBoundingClientRect().top < innerHeight) return;
    node.classList.add('home-reveal');
    node.style.setProperty('--wait', `${(index % 4) * 90}ms`);
    seen.observe(node);
  });
}

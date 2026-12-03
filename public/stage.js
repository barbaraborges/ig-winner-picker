// The draw stage: a raffle ticket whose stub tears off at the reveal. Space, Enter or a tap starts it. R resets (for rehearsals), F toggles full screen.

const data = JSON.parse(document.getElementById('draw-data').textContent);
const theme = JSON.parse(document.getElementById('theme-data').textContent);
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const stage = document.querySelector('.stage');
const reel = document.querySelector('.stage-reel');
const winnerEl = document.querySelector('.stage-winner');
const canvas = document.querySelector('.confetti');

let state = 'intro';
let timers = [];
let confettiFrame = 0;

function show(phase) {
  for (const el of document.querySelectorAll('.phase')) el.hidden = el.dataset.phase !== phase;
}

function later(fn, ms) {
  timers.push(setTimeout(fn, ms));
}

function start() {
  if (state !== 'intro') return;
  if (reduceMotion || !data.winner || data.roll.length === 0) return reveal();
  state = 'rolling';
  show('rolling');

  // Fast at first, then each name lingers a little longer, like a slowing wheel.
  const ticks = 34;
  let elapsed = 0;
  for (let i = 0; i < ticks; i++) {
    const progress = i / (ticks - 1);
    elapsed += 50 + progress ** 3 * 420;
    later(() => setReel(data.roll[i % data.roll.length]), elapsed);
  }
  later(reveal, elapsed + 650);
}

function setReel(text) {
  reel.textContent = text;
  reel.classList.remove('tick');
  void reel.offsetWidth; // restart the CSS animation
  reel.classList.add('tick');
}

function reveal() {
  state = 'winner';
  stage.classList.add('torn');
  show('winner');
  fitWinner();
  if (data.winner && !reduceMotion) launchConfetti();
}

/** Shrinks the winner's handle until it fits on the stage (handles can be 30 characters). */
function fitWinner() {
  const height = stage.clientHeight;
  let size = height * 0.07;
  winnerEl.style.fontSize = `${size}px`;
  winnerEl.style.whiteSpace = 'nowrap';
  const maxWidth = winnerEl.parentElement.clientWidth;
  while (winnerEl.scrollWidth > maxWidth && size > height * 0.02) {
    size *= 0.95;
    winnerEl.style.fontSize = `${size}px`;
  }
  // Only allow wrapping if even the smallest size doesn't fit on one line.
  if (winnerEl.scrollWidth > maxWidth) winnerEl.style.whiteSpace = '';
}

function reset() {
  timers.forEach(clearTimeout);
  timers = [];
  cancelAnimationFrame(confettiFrame);
  canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height);
  stage.classList.remove('torn');
  state = 'intro';
  show('intro');
}

function launchConfetti() {
  const ctx = canvas.getContext('2d');
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  canvas.width = w * dpr;
  canvas.height = h * dpr;
  ctx.scale(dpr, dpr);

  const colors = theme.confetti;
  const pieces = [];
  const piece = (x, y, vx, vy) => ({
    x,
    y,
    vx,
    vy,
    size: (0.012 + Math.random() * 0.014) * h,
    rotation: Math.random() * Math.PI,
    spin: (Math.random() - 0.5) * 0.3,
    wobble: Math.random() * Math.PI * 2,
    color: colors[Math.floor(Math.random() * colors.length)],
    round: Math.random() < 0.3,
  });

  // Two bursts from the bottom corners…
  for (let i = 0; i < 90; i++) {
    const speed = h * (0.018 + Math.random() * 0.014);
    const angle = (-70 + (Math.random() - 0.5) * 30) * (Math.PI / 180);
    pieces.push(piece(0, h, Math.cos(angle) * speed * 0.55, Math.sin(angle) * speed));
    pieces.push(piece(w, h, -Math.cos(angle) * speed * 0.55, Math.sin(angle) * speed));
  }
  // …and a gentle rain from the top.
  for (let i = 0; i < 70; i++) {
    pieces.push(piece(Math.random() * w, -Math.random() * h * 0.6, (Math.random() - 0.5) * 2, h * 0.003));
  }

  const gravity = h * 0.00045;
  const started = performance.now();
  const frame = (t) => {
    ctx.clearRect(0, 0, w, h);
    const age = t - started;
    for (const p of pieces) {
      p.vy += gravity;
      p.vx *= 0.99;
      p.vy = Math.min(p.vy, h * 0.006);
      p.wobble += 0.08;
      p.x += p.vx + Math.sin(p.wobble) * 0.6;
      p.y += p.vy;
      p.rotation += p.spin;
      ctx.save();
      ctx.globalAlpha = age > 6000 ? Math.max(0, 1 - (age - 6000) / 1500) : 1;
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rotation);
      ctx.fillStyle = p.color;
      if (p.round) {
        ctx.beginPath();
        ctx.arc(0, 0, p.size / 2.4, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2.2);
      }
      ctx.restore();
    }
    if (age < 7500) confettiFrame = requestAnimationFrame(frame);
    else ctx.clearRect(0, 0, w, h);
  };
  confettiFrame = requestAnimationFrame(frame);
}

document.addEventListener('keydown', (event) => {
  if (event.key === ' ' || event.key === 'Enter') {
    event.preventDefault();
    start();
  } else if (event.key === 'r' || event.key === 'R') {
    reset();
  } else if (event.key === 'f' || event.key === 'F') {
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen().catch(() => {});
  }
});
document.addEventListener('click', start);
window.addEventListener('resize', () => {
  if (state === 'winner') fitWinner();
});

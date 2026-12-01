const body = document.body;
const stage = document.getElementById('stage');
const input = document.getElementById('link');
const hint = document.getElementById('hint');

// ---------- playing ----------

// The video keeps its shape inside the window; the spare space stays black.
window.api.onAspect((a) => document.documentElement.style.setProperty('--aspect', a));

window.api.onPlay(({ url }) => {
  let frame = stage.querySelector('iframe');
  if (!frame) {
    frame = document.createElement('iframe');
    frame.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen; clipboard-write';
    frame.allowFullscreen = true;
    frame.referrerPolicy = 'strict-origin-when-cross-origin';
    stage.appendChild(frame);
  }
  frame.src = url;
  body.classList.add('playing');
  input.value = '';
  setHint('');
  frame.focus();
});

// ---------- entering a link ----------

function setHint(msg) {
  hint.textContent = msg || 'Ctrl+V to paste';
  hint.classList.toggle('error', !!msg);
}

async function submit(text) {
  if (!text.trim()) return;
  if (!(await window.api.load(text))) setHint('That is not a YouTube link');
}

// Valid links pasted with Ctrl+V are caught by the main process; this covers
// right-click paste and links that did not parse.
input.addEventListener('paste', (e) => {
  const text = e.clipboardData.getData('text');
  if (text) { e.preventDefault(); input.value = text; submit(text); }
});
input.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') submit(input.value);
  else if (e.key === 'Escape') { input.value = ''; setHint(''); }
});
input.addEventListener('input', () => setHint(''));

// Dropping a link from a browser onto the empty window.
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => {
  e.preventDefault();
  const text = e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text/plain');
  if (text) submit(text.split('\n')[0]);
});

// ---------- window buttons ----------

document.getElementById('btn-min').addEventListener('click', () => window.api.win('minimize'));
document.getElementById('btn-max').addEventListener('click', () => window.api.win('toggle-max'));
document.getElementById('btn-close').addEventListener('click', () => window.api.win('close'));

window.api.onHot((v) => body.classList.toggle('show-controls', v));
window.api.onMaximized((v) => body.classList.toggle('maximized', v));

input.focus();

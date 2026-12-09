import { L } from './i18n.js';
// In-Page-UI: Countdown-Ring über dem Ziel-Knopf und Toasts.
// Alles lebt in einem geschlossenen Shadow-DOM und (wenn möglich) im Top-Layer,
// damit Seiten-CSS nichts kaputt macht und Modal-Dialoge uns nicht verdecken.

const CSS = `
:host { all: initial; }
* { box-sizing: border-box; }
.layer { position: fixed; inset: 0; pointer-events: none; font: 12.5px/1.35 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; color: #0f172a; }
.hl { position: fixed; border: 2px solid var(--c); border-radius: 8px; animation: pulse 1s ease-in-out infinite alternate; }
@keyframes pulse { from { box-shadow: 0 0 0 2px color-mix(in srgb, var(--c) 15%, transparent); } to { box-shadow: 0 0 0 7px color-mix(in srgb, var(--c) 28%, transparent); } }
.ring { position: fixed; width: 34px; height: 34px; pointer-events: auto; cursor: pointer; filter: drop-shadow(0 2px 5px rgba(15,23,42,.3)); }
.ring svg.track { width: 34px; height: 34px; display: block; }
.ring .cookie { position: absolute; left: 8px; top: 8px; width: 18px; height: 18px; }
.ring:hover .cookie { opacity: 0; }
.ring:hover::after { content: "✕"; position: absolute; inset: 0; display: grid; place-items: center; color: #b91c1c; font-size: 14px; font-weight: 700; }
.pill { position: fixed; left: 50%; bottom: 18px; transform: translateX(-50%); display: flex; align-items: center; gap: 8px; pointer-events: auto;
  background: rgba(255,255,255,.72); -webkit-backdrop-filter: blur(14px) saturate(1.5); backdrop-filter: blur(14px) saturate(1.5);
  border: 1px solid rgba(15,23,42,.08); border-radius: 999px; padding: 4px 12px 4px 4px; box-shadow: 0 6px 18px rgba(15,23,42,.16); font-weight: 600; }
.pill .ring { position: relative; filter: none; }
.toasts { position: fixed; top: 12px; right: 12px; display: flex; flex-direction: column; gap: 6px; width: min(290px, calc(100vw - 24px)); }
.toast { pointer-events: auto; position: relative; border-radius: 12px; padding: 8px 10px; display: grid; grid-template-columns: 18px 1fr 14px; gap: 1px 8px; align-items: start;
  background: rgba(255,255,255,.68); -webkit-backdrop-filter: blur(16px) saturate(1.6); backdrop-filter: blur(16px) saturate(1.6);
  border: 1px solid rgba(15,23,42,.08); box-shadow: 0 6px 20px rgba(15,23,42,.12); animation: slide .18s ease-out; }
@keyframes slide { from { transform: translateY(-6px); opacity: 0; } to { transform: none; opacity: 1; } }
.toast .icon { position: relative; width: 18px; height: 18px; margin-top: 1px; }
.toast .icon svg { width: 18px; height: 18px; display: block; }
.toast .icon .dot { position: absolute; right: -2px; bottom: -2px; width: 8px; height: 8px; border-radius: 50%; border: 1.5px solid #fff; background: #64748b; }
.toast.ok .dot { background: #16a34a; } .toast.warn .dot { background: #ea580c; } .toast.error .dot { background: #dc2626; }
.toast .title { font-weight: 600; font-size: 12.5px; }
.toast .text { grid-column: 2; color: #475569; font-size: 12px; white-space: pre-line; overflow-wrap: anywhere; }
.toast .close { all: unset; cursor: pointer; color: #94a3b8; font-size: 11px; line-height: 18px; text-align: center; opacity: 0; transition: opacity .15s; }
.toast:hover .close { opacity: 1; }
.toast .close:hover { color: #0f172a; }
.toast .actions { grid-column: 2; display: flex; gap: 12px; margin-top: 3px; flex-wrap: wrap; }
.toast .actions button { all: unset; cursor: pointer; font-size: 12px; color: #1d4ed8; font-weight: 600; }
.toast .actions button:hover { text-decoration: underline; }
.toast .actions button.secondary { color: #64748b; font-weight: 500; }
@media (prefers-color-scheme: dark) {
  .layer { color: #f1f5f9; }
  .toast, .pill { background: rgba(30,41,59,.66); border-color: rgba(255,255,255,.1); }
  .toast .text { color: #cbd5e1; }
  .toast .icon .dot { border-color: #1e293b; }
  .toast .actions button { color: #93c5fd; }
  .toast .actions button.secondary { color: #94a3b8; }
}
`;

// Das Keks-Symbol des Plugins (wie im Erweiterungs-Icon, ohne Haken)
const COOKIE_SVG = `<svg viewBox="0 0 24 24" aria-hidden="true">
  <path d="M12 2a10 10 0 1 0 9.95 9.05 3.6 3.6 0 0 1-3.5-1.75A3.6 3.6 0 0 1 14.6 5.2 3.6 3.6 0 0 1 12.9 2.04 10 10 0 0 0 12 2z"
    fill="#d69852" stroke="#966028" stroke-width="1.1"/>
  <circle cx="8" cy="8.5" r="1.6" fill="#5c3416"/><circle cx="13.5" cy="12" r="1.4" fill="#5c3416"/>
  <circle cx="8.6" cy="15" r="1.7" fill="#5c3416"/><circle cx="14.5" cy="17" r="1.2" fill="#5c3416"/><circle cx="5.6" cy="12" r="1" fill="#5c3416"/>
</svg>`;
const R = 13.5;
const CIRC = 2 * Math.PI * R;

function ringSvg(color) {
  return `<svg class="track" viewBox="0 0 34 34"><circle cx="17" cy="17" r="16.5" fill="#fff"/>
    <circle cx="17" cy="17" r="${R}" fill="none" stroke="#e2e8f0" stroke-width="3"/>
    <circle class="prog" cx="17" cy="17" r="${R}" fill="none" stroke="${color}" stroke-width="3" stroke-linecap="round"
      transform="rotate(-90 17 17)" stroke-dasharray="${CIRC}" stroke-dashoffset="0"/></svg>${COOKIE_SVG.replace('<svg', '<svg class="cookie"')}`;
}

export function createUI() {
  let host, root, layer, toastBox, backdropFix;

  function ensure() {
    if (host && host.isConnected) return;
    host = document.createElement('cookie-autopilot-ui');
    host.setAttribute(
      'style',
      'all: initial !important; position: fixed !important; inset: 0 !important; width: 100vw !important; height: 100vh !important; ' +
        'margin: 0 !important; padding: 0 !important; border: 0 !important; background: transparent !important; overflow: visible !important; ' +
        'pointer-events: none !important; z-index: 2147483647 !important; display: block !important; color-scheme: light !important;',
    );
    try { host.popover = 'manual'; } catch {}
    root = host.attachShadow({ mode: 'closed' });
    root.innerHTML = `<style>${CSS}</style><div class="layer"><div class="toasts"></div></div>`;
    layer = root.querySelector('.layer');
    toastBox = root.querySelector('.toasts');
    (document.documentElement || document).appendChild(host);
    // Als Popover liegt der Host im Top-Layer und bekommt ein ::backdrop. Manche Seiten färben jedes
    // ::backdrop global ein (dailymail: dunkelgrau 80 %) – das würde die ganze Seite abdunkeln.
    if (!backdropFix || !backdropFix.isConnected) {
      backdropFix = document.createElement('style');
      backdropFix.textContent = 'cookie-autopilot-ui::backdrop { background: none !important; backdrop-filter: none !important; -webkit-backdrop-filter: none !important; }';
      (document.head || document.documentElement).appendChild(backdropFix);
    }
  }

  // in den Top-Layer (über Modal-Dialoge) heben
  function raise() {
    ensure();
    try {
      if (host.matches(':popover-open')) host.hidePopover();
      host.showPopover();
    } catch {}
  }

  function isOurs(node) {
    return node === host;
  }

  /**
   * Zeigt den Countdown. target: Element oder null (dann Pille unten mittig).
   * Liefert { done: Promise<'go'|'cancel'>, cancel(reason) }.
   */
  function countdown({ target, title, short, durationMs, color = '#2563eb' }) {
    raise();
    const els = [];
    let raf = 0;
    let resolveFn;
    const done = new Promise((r) => (resolveFn = r));
    let finished = false;
    const start = performance.now();

    // Kein Text am Knopf: nur Kreis mit Keks. Was passiert, steht im Tooltip.
    let ringEl, hlEl;
    ringEl = document.createElement('div');
    ringEl.className = 'ring';
    ringEl.title = `${title}\n${L('Klicken oder Esc = abbrechen', 'Click or Esc = cancel')}`;
    ringEl.innerHTML = ringSvg(color);
    if (target) {
      hlEl = document.createElement('div');
      hlEl.className = 'hl';
      hlEl.style.setProperty('--c', color);
      els.push(hlEl, ringEl);
    } else {
      // Kein Knopf zum Zeigen: kleine Pille unten mittig mit einem Wort
      const pill = document.createElement('div');
      pill.className = 'pill';
      pill.title = ringEl.title;
      const txt = document.createElement('span');
      txt.textContent = short || '';
      pill.append(ringEl, txt);
      pill.addEventListener('click', () => finish('cancel'));
      els.push(pill);
    }
    ringEl.addEventListener('click', () => finish('cancel'));
    els.forEach((e) => layer.appendChild(e));

    const prog = ringEl.querySelector('.prog');

    function place() {
      if (!target) return;
      const r = target.getBoundingClientRect();
      const visible = r.width > 0 && r.height > 0 && target.isConnected;
      for (const e of [hlEl, ringEl]) e.style.display = visible ? '' : 'none';
      if (!visible) return;
      Object.assign(hlEl.style, { left: `${r.left - 4}px`, top: `${r.top - 4}px`, width: `${r.width + 8}px`, height: `${r.height + 8}px` });
      // Ring über der rechten oberen Ecke des Knopfs
      const vw = innerWidth, vh = innerHeight;
      const rx = Math.min(Math.max(r.right - 17, 4), vw - 38);
      let ry = r.top - 28;
      if (ry < 4) ry = Math.min(r.bottom - 6, vh - 38);
      Object.assign(ringEl.style, { left: `${rx}px`, top: `${ry}px` });
    }

    function tick(now) {
      if (finished) return;
      const t = Math.min(1, (now - start) / durationMs);
      prog.setAttribute('stroke-dashoffset', String(CIRC * t));
      place();
      if (t >= 1) return finish('go');
      raf = requestAnimationFrame(tick);
    }

    function finish(result) {
      if (finished) return;
      finished = true;
      cancelAnimationFrame(raf);
      els.forEach((e) => e.remove());
      resolveFn(result);
    }

    place();
    raf = requestAnimationFrame(tick);
    return { done, cancel: () => finish('cancel'), isOurs };
  }

  /** toast: { kind, title, text, actions: [{ id, label, secondary }] }, onAction(id) */
  function toast(t, onAction) {
    raise();
    const el = document.createElement('div');
    el.className = `toast ${t.kind || 'info'}`;
    el.innerHTML = `<div class="icon">${COOKIE_SVG}<span class="dot"></span></div><div class="title"></div><button class="close" title="${L('Schließen', 'Close')}">✕</button><div class="text"></div>`;
    el.querySelector('.title').textContent = t.title;
    el.querySelector('.text').textContent = t.text || '';
    if (!t.text) el.querySelector('.text').remove();
    if (t.actions?.length) {
      const a = document.createElement('div');
      a.className = 'actions';
      for (const act of t.actions) {
        const b = document.createElement('button');
        b.textContent = act.label;
        if (act.secondary) b.className = 'secondary';
        b.addEventListener('click', () => {
          close();
          onAction?.(act.id);
        });
        a.appendChild(b);
      }
      el.appendChild(a);
    }
    const close = () => el.remove();
    el.querySelector('.close').addEventListener('click', close);
    toastBox.appendChild(el);
    while (toastBox.children.length > 3) toastBox.firstChild.remove();

    // automatisch schließen, Hover hält den Toast offen
    const ms = t.sticky ? 0 : t.kind === 'ok' || t.kind === 'info' ? 4000 : 12000;
    if (ms) {
      let timer = setTimeout(close, ms);
      el.addEventListener('mouseenter', () => clearTimeout(timer));
      el.addEventListener('mouseleave', () => (timer = setTimeout(close, 2500)));
    }
  }

  return { countdown, toast, isOurs: (n) => n === host };
}

import { CELLS, START, MAX_MOVES, VERSION, dailyBoard, validateRoute } from './engine.mjs';

const W = 1080, H = 1350, M = 72;
const INK = '#161329', TEXT = '#f8eedf', MUTED = '#c5b8d4', PEACH = '#ffc185', LILAC = '#d2b7fb', SEA = '#a2e4d8', VOID = '#f2a8bb';
const COLORS = { start: LILAC, dust: MUTED, shard: SEA, relic: PEACH, rift: VOID };
const DISPLAY = "800 {s}px Oxanium, 'Arial Black', sans-serif", BODY = "{w} {s}px 'Public Sans', Arial, sans-serif";
const font = (tpl, s, w = 600) => tpl.replace('{s}', s).replace('{w}', w);
const dateFormat = new Intl.DateTimeFormat('en', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' });
const cellName = i => `${'ABCDE'[i % 5]}${Math.floor(i / 5) + 1}`;

// Same-origin asset, so the canvas never taints. A missing backdrop degrades to the plain gradient.
let backdrop;
const loadBackdrop = () => backdrop ??= new Promise(resolve => {
  const img = new Image();
  img.onload = () => resolve(img);
  img.onerror = () => resolve(null);
  img.src = new URL('./assets/rift.webp', import.meta.url);
});
if (typeof Image !== 'undefined') loadBackdrop(); // Warm up so a later tap keeps its user activation for native share.

function glyph(ctx, kind, x, y, r, color) {
  ctx.save();
  ctx.translate(x, y);
  ctx.strokeStyle = ctx.fillStyle = color;
  ctx.lineWidth = r * .16;
  ctx.lineJoin = ctx.lineCap = 'round';
  ctx.beginPath();
  if (kind === 'start') { ctx.rect(-r * .7, -r * .7, r * 1.4, r * 1.4); ctx.stroke(); ctx.beginPath(); ctx.arc(0, 0, r * .25, 0, 7); ctx.fill(); }
  else if (kind === 'dust') { for (const a of [0, Math.PI / 2]) { ctx.moveTo(Math.cos(a) * r * .8, Math.sin(a) * r * .8); ctx.lineTo(-Math.cos(a) * r * .8, -Math.sin(a) * r * .8); } ctx.stroke(); }
  else if (kind === 'shard') { ctx.moveTo(0, -r); ctx.lineTo(r * .75, 0); ctx.lineTo(0, r); ctx.lineTo(-r * .75, 0); ctx.closePath(); ctx.fill(); }
  else if (kind === 'relic') {
    ctx.arc(0, 0, r * .45, 0, 7); ctx.fill(); ctx.beginPath();
    for (let a = 0; a < 8; a++) { ctx.moveTo(Math.cos(a * Math.PI / 4) * r * .65, Math.sin(a * Math.PI / 4) * r * .65); ctx.lineTo(Math.cos(a * Math.PI / 4) * r, Math.sin(a * Math.PI / 4) * r); }
    ctx.stroke();
  } else {
    for (let a = 0; a < 6; a++) ctx.lineTo(Math.cos(a * Math.PI / 3) * r, Math.sin(a * Math.PI / 3) * r);
    ctx.closePath(); ctx.stroke(); ctx.beginPath();
    ctx.moveTo(-r * .4, -r * .4); ctx.lineTo(r * .4, r * .4); ctx.moveTo(r * .4, -r * .4); ctx.lineTo(-r * .4, r * .4); ctx.stroke();
  }
  ctx.restore();
}

function fit(ctx, text, tpl, size, max, weight) {
  for (; size > 20; size -= 2) { ctx.font = font(tpl, size, weight); if (ctx.measureText(text).width <= max) break; }
}

async function draw(run, day, board, moves) {
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d');
  await Promise.all([DISPLAY, BODY].map(tpl => document.fonts?.load(font(tpl, 40, 700)).catch(() => {})));
  ctx.fillStyle = INK; ctx.fillRect(0, 0, W, H);
  const img = await loadBackdrop();
  if (img) { // object-fit: cover
    const k = Math.max(W / img.naturalWidth, H / img.naturalHeight);
    ctx.drawImage(img, (W - img.naturalWidth * k) / 2, (H - img.naturalHeight * k) / 2, img.naturalWidth * k, img.naturalHeight * k);
  }
  const scrim = ctx.createLinearGradient(0, 0, 0, H);
  scrim.addColorStop(0, 'rgba(22,19,41,.62)'); scrim.addColorStop(.45, 'rgba(22,19,41,.8)'); scrim.addColorStop(1, 'rgba(16,15,34,.96)');
  ctx.fillStyle = scrim; ctx.fillRect(0, 0, W, H);

  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = PEACH; ctx.font = font(DISPLAY, 44); ctx.letterSpacing = '6px'; ctx.textAlign = 'left';
  ctx.fillText('RIFT RELAY', M, 118);
  ctx.letterSpacing = '0px'; ctx.fillStyle = MUTED; ctx.font = font(BODY, 34, 600); ctx.textAlign = 'right';
  ctx.fillText(dateFormat.format(new Date(day)), W - M, 118);
  ctx.textAlign = 'left';

  ctx.fillStyle = MUTED; ctx.font = font(BODY, 26, 700); ctx.letterSpacing = '4px';
  ctx.fillText('PILOT', M, 192); ctx.letterSpacing = '0px';
  ctx.fillStyle = TEXT; fit(ctx, run.pilot, DISPLAY, 64, W - M * 2);
  ctx.fillText(run.pilot, M, 254);

  ctx.fillStyle = TEXT; ctx.font = font(DISPLAY, 250);
  ctx.fillText(String(run.score), M - 6, 500);
  const sw = ctx.measureText(String(run.score)).width;
  ctx.fillStyle = PEACH; ctx.font = font(DISPLAY, 46);
  ctx.fillText('points', M + sw + 16, 500);
  ctx.fillStyle = MUTED; ctx.font = font(BODY, 32, 600);
  ctx.fillText(`${moves} ${moves === 1 ? 'move' : 'moves'}${run.route.length === MAX_MOVES + 1 ? ' · full route bonus' : ''}`, M + sw + 16, 450);

  // Board: shape and color both encode the tile kind.
  const C = 104, G = 8, bx = M, by = 568, center = i => [bx + i % 5 * (C + G) + C / 2, by + Math.floor(i / 5) * (C + G) + C / 2];
  const visited = new Map(run.route.map((tile, step) => [tile, step]));
  board.forEach((kind, i) => {
    const [cx, cy] = center(i), on = visited.has(i);
    ctx.fillStyle = on ? 'rgba(48,41,76,.95)' : 'rgba(33,27,52,.8)';
    ctx.strokeStyle = on ? COLORS[kind] : 'rgba(81,71,99,.9)'; ctx.lineWidth = on ? 3 : 2;
    ctx.beginPath(); ctx.roundRect(cx - C / 2, cy - C / 2, C, C, 10); ctx.fill(); ctx.stroke();
  });
  ctx.beginPath();
  run.route.forEach((tile, n) => ctx[n ? 'lineTo' : 'moveTo'](...center(tile)));
  ctx.strokeStyle = 'rgba(248,238,223,.8)'; ctx.lineWidth = 6; ctx.lineJoin = ctx.lineCap = 'round'; ctx.stroke();
  board.forEach((kind, i) => {
    const [cx, cy] = center(i), on = visited.has(i);
    ctx.globalAlpha = on ? 1 : .5;
    ctx.fillStyle = 'rgba(22,19,41,.9)'; ctx.beginPath(); ctx.arc(cx, cy, 30, 0, 7); ctx.fill();
    glyph(ctx, kind, cx, cy, 26, COLORS[kind]);
    ctx.globalAlpha = 1;
    if (visited.get(i) > 0) {
      ctx.fillStyle = TEXT; ctx.font = font(BODY, 24, 800); ctx.textAlign = 'right';
      ctx.fillText(String(visited.get(i)), cx + C / 2 - 8, cy + C / 2 - 8); ctx.textAlign = 'left';
    }
  });

  // Legend straight from the engine's points table.
  const lx = bx + 5 * C + 4 * G + 56;
  ctx.fillStyle = MUTED; ctx.font = font(BODY, 24, 700); ctx.letterSpacing = '4px';
  ctx.fillText('LEGEND', lx, by + 22); ctx.letterSpacing = '0px';
  Object.keys(CELLS).forEach((kind, n) => {
    const y = by + 92 + n * 92;
    glyph(ctx, kind, lx + 24, y - 10, 24, COLORS[kind]);
    ctx.fillStyle = TEXT; ctx.font = font(BODY, 30, 700); ctx.fillText(CELLS[kind].name, lx + 68, y - 12);
    ctx.fillStyle = MUTED; ctx.font = font(BODY, 26, 600);
    ctx.fillText(kind === 'start' ? 'Route begins here' : `${CELLS[kind].points > 0 ? '+' : ''}${CELLS[kind].points} points`, lx + 68, y + 20);
  });

  const trail = run.route.map(cellName).join(' > ');
  ctx.fillStyle = MUTED; ctx.font = font(BODY, 24, 700); ctx.letterSpacing = '4px';
  ctx.fillText('ROUTE', M, 1210); ctx.letterSpacing = '0px';
  ctx.fillStyle = TEXT; fit(ctx, trail, BODY, 32, W - M * 2, 600);
  ctx.fillText(trail, M, 1254);

  ctx.fillStyle = PEACH; ctx.font = font(DISPLAY, 44);
  ctx.fillText(`Can you beat ${run.score}?`, M, 1316);
  return { canvas, trail };
}

const toBlob = canvas => new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(Error('PNG export failed')), 'image/png'));

/**
 * Draws the score postcard and shares it (mobile) or downloads it (desktop).
 * Resolves with { status: 'shared' | 'downloaded' | 'cancelled' | 'error', message, alt }.
 * Never rejects; show `message` in an aria-live region. Call it directly from a click handler.
 */
export async function shareScore(run, url, roomLink) {
  try {
    if (!run || typeof run.pilot !== 'string' || run.version !== VERSION || validateRoute(run.day, run.route) !== run.score || run.route[0] !== START)
      throw Error('invalid run');
    const moves = run.route.length - 1, date = dateFormat.format(new Date(run.day));
    const { canvas, trail } = await draw(run, run.day, dailyBoard(run.day), moves);
    const blob = await toBlob(canvas);
    const alt = `Rift Relay score card: ${run.pilot} scored ${run.score} points in ${moves} moves on the ${date} board. Route ${trail}.`;
    const name = `rift-relay-${run.day}-${run.score}.png`;
    const file = new File([blob], name, { type: 'image/png' });
    const text = [`I banked ${run.score} points on the ${date} Rift Relay board. Think you can beat me?`,
      roomLink && `Join my friend room: ${roomLink}`, url && `Watch my route: ${url}`].filter(Boolean).join('\n');
    const data = { files: [file], title: 'Rift Relay', text };
    if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.(data)) {
      try {
        await navigator.share(data);
        return { status: 'shared', message: 'Score card shared.', alt };
      } catch (error) {
        if (error.name === 'AbortError') return { status: 'cancelled', message: 'Share cancelled.', alt };
        // Share sheet refused (e.g. lost user activation): fall through to the download.
      }
    }
    const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: name });
    document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 60000);
    return { status: 'downloaded', message: 'Score card saved as a PNG.', alt };
  } catch {
    return { status: 'error', message: 'Could not make the score card. Your run is safe; try again.', alt: '' };
  }
}

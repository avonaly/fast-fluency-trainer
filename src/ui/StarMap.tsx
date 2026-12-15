// The child's home sky: a canvas you can pan and pinch-zoom. Every fact is a
// star whose brightness is how well it's known; a family's lines join into its
// picture only once every star in it is known, with a short celebration the
// first time. Geometry comes from starMap.ts.
import { useEffect, useRef } from 'preact/hooks';
import { seeded, skyExtent, type Level, type MapGroup } from './starMap';

export interface StarMapProps {
  groups: MapGroup[];
  level: (cardId: string) => Level;
  /** Families drawn (unlocked). */
  visible: Set<string>;
  /** The next family to find, drawn as a faint haze. */
  next: string | null;
  /** Families whose every star is known. */
  complete: Set<string>;
  tonight: string | null;
  /** Child-facing names: the family's while it fills in, the picture's once complete. */
  name: (g: MapGroup, complete: boolean) => string;
  prompt: (cardId: string) => string;
  /** A family that has just been completed: fly to it and draw its lines in. */
  celebrate: string | null;
  onCelebrate?: (g: MapGroup) => void;
}

const reduceMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

interface Field {
  x: number;
  y: number;
  s: number;
  a: number;
  c: string;
}
let FIELD: Field[] | null = null;
function field(): Field[] {
  if (FIELD) return FIELD;
  const r = seeded('field');
  FIELD = [];
  for (let i = 0; i < 2400; i++) {
    const band = r() < 0.45;
    let x: number;
    let y: number;
    if (band) {
      const t = r() * 4000 - 2000;
      x = t;
      y = t * 0.35 + (r() + r() + r() - 1.5) * 220;
    } else {
      x = r() * 4400 - 2200;
      y = r() * 4400 - 2200;
    }
    FIELD.push({ x, y, s: r() ** 2.4 * 1.3 + 0.25, a: 0.18 + r() * 0.5, c: r() < 0.2 ? '#ffe9c4' : r() < 0.5 ? '#c9d4ff' : '#ffffff' });
  }
  return FIELD;
}

/** Four soft points with curved sides. */
function sparkle(c: CanvasRenderingContext2D, x: number, y: number, r: number) {
  const w = r * 0.32;
  c.beginPath();
  c.moveTo(x, y - r);
  c.quadraticCurveTo(x + w, y - w, x + r, y);
  c.quadraticCurveTo(x + w, y + w, x, y + r);
  c.quadraticCurveTo(x - w, y + w, x - r, y);
  c.quadraticCurveTo(x - w, y - w, x, y - r);
  c.fill();
}
function halo(c: CanvasRenderingContext2D, x: number, y: number, r: number, a: number) {
  const g = c.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, `rgba(255,214,140,${a})`);
  g.addColorStop(1, 'rgba(255,214,140,0)');
  c.fillStyle = g;
  c.beginPath();
  c.arc(x, y, r, 0, 7);
  c.fill();
}

/**
 * One star. `k` scales with zoom (so stars stay readable far out without turning
 * into blobs), `flash` is the celebration pulse. Known stars twinkle on their
 * own beat and now and then catch the light; nothing moves with reduced motion.
 */
export function drawStar(c: CanvasRenderingContext2D, x: number, y: number, lv: Level, t: number, phase: number, k: number, flash = 0, still = false) {
  if (!lv) return;
  if (lv === 1) {
    c.fillStyle = 'rgba(160,167,220,0.8)';
    c.beginPath();
    c.arc(x, y, Math.max(1.3, 1.9 * k), 0, 7);
    c.fill();
    return;
  }
  const beat = still ? 1 : lv === 2 ? 0.94 + 0.06 * Math.sin(t / 900 + phase) : 0.86 + 0.14 * Math.sin(t / (lv === 4 ? 480 : 720) + phase);
  const glint = still || lv < 3 ? 0 : Math.max(0, Math.sin(t / 1700 + phase * 3)) ** 14;
  const f = 1 + flash * 0.5;
  const r = [0, 0, 4, 6.8, 9.2][lv] * k * f * beat * (1 + glint * 0.4);
  halo(c, x, y, r * (2.1 + glint), [0, 0, 0.12, 0.2, 0.28][lv] * beat + glint * 0.25 + flash * 0.18);
  c.fillStyle = lv === 2 ? '#f4dcb0' : lv === 3 ? '#fff6e5' : '#ffd772';
  sparkle(c, x, y, r);
}

export function StarMap(p: StarMapProps) {
  const cv = useRef<HTMLCanvasElement>(null);
  const props = useRef(p);
  props.current = p;
  const api = useRef<{ zoom: (f: number) => void; home: () => void } | null>(null);

  useEffect(() => {
    const canvas = cv.current!;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const still = reduceMotion();
    let W = 0;
    let H = 0;
    let dpr = 1;
    const cam = { x: 0, y: 0, z: 1 };
    const fit = () => {
      dpr = Math.min(devicePixelRatio || 1, 2);
      W = canvas.clientWidth;
      H = canvas.clientHeight;
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
    };
    fit();
    (canvas as unknown as { __cam: typeof cam }).__cam = cam; // read by the browser test
    // The open part of the screen: below the top bar, above the bottom card.
    let topInset = 64;
    const foot = () => (canvas.closest('.map-screen')?.querySelector('.sky-foot') as HTMLElement | null)?.offsetHeight ?? 0;
    const view = () => {
      const bottom = foot() + 24;
      return { w: W, h: Math.max(120, H - topInset - bottom), cy: (topInset + H - bottom) / 2 };
    };
    const extent = () => skyExtent(props.current.groups, (g) => props.current.visible.has(g.family));
    const zMin = () => (Math.min(W, view().h) / (2 * extent())) * 0.95;
    const clampZ = (z: number) => Math.max(Math.min(zMin() * 0.9, 0.9), Math.min(3, z));
    const focusZ = (g: MapGroup) => { const v = view(); return Math.min(1.1, v.w / (g.r * 6.2), v.h / (g.r * 4.4)); };
    let flight: { from: typeof cam; to: typeof cam; t0: number; dur: number } | null = null;
    const flyTo = (x: number, y: number, z: number, dur = 900) => {
      const to = { x, y, z: clampZ(z) };
      if (still) Object.assign(cam, to);
      else flight = { from: { ...cam }, to, t0: performance.now(), dur };
    };
    const byFamily = (f: string | null) => props.current.groups.find((g) => g.family === f);
    const focus = (g: MapGroup | undefined, dur?: number) => g && flyTo(g.cx, g.cy, focusZ(g), dur);
    // Tonight's family sits on the edge of the sky, so lean the view towards the
    // middle: the pictures already made show alongside it.
    const tonightView = (g: MapGroup) => {
      const z = clampZ(focusZ(g));
      const vis = props.current.groups.filter((h) => props.current.visible.has(h.family));
      const mx = vis.reduce((t, h) => t + h.cx, 0) / Math.max(1, vis.length);
      const my = vis.reduce((t, h) => t + h.cy, 0) / Math.max(1, vis.length);
      const v = view();
      let dx = (mx - g.cx) * 0.4;
      let dy = (my - g.cy) * 0.4;
      // keep tonight's stars well inside the view
      const maxX = Math.max(0, v.w / 2 / z - g.r * 1.3 - 40 / z);
      const maxY = Math.max(0, v.h / 2 / z - g.r * 1.3);
      dx = Math.max(-maxX, Math.min(maxX, dx));
      dy = Math.max(-maxY, Math.min(maxY, dy));
      return { x: g.cx + dx, y: g.cy + dy, z };
    };
    {
      const g = byFamily(props.current.tonight) ?? props.current.groups[0];
      if (g) Object.assign(cam, tonightView(g));
    }
    api.current = {
      zoom: (f) => flyTo(cam.x, cam.y, cam.z * f, 400),
      home: () => {
        const g = byFamily(props.current.tonight);
        if (g) {
          const t = tonightView(g);
          flyTo(t.x, t.y, t.z);
        }
      },
    };

    let party: { g: MapGroup; t0: number; sparks: { a: number; v: number; s: number }[] } | null = null;
    let partyFor: string | null = null;
    const toScreen = (x: number, y: number): [number, number] => [(x - cam.x) * cam.z + W / 2, (y - cam.y) * cam.z + CY];

    let CY = 0;
    let raf = 0;
    const frame = (t: number) => {
      const P = props.current;
      // Keep the sky still when the open area changes (the card grows, the banner goes).
      const cy = view().cy;
      if (CY && cy !== CY) cam.y += (cy - CY) / cam.z;
      if (flight) flight.to.y += (cy - CY) / flight.to.z;
      CY = cy;
      if (P.celebrate && P.celebrate !== partyFor) {
        partyFor = P.celebrate;
        const g = byFamily(P.celebrate);
        if (g) {
          topInset = 150; // room for the banner
          CY = view().cy;
          focus(g, 800);
          const r = seeded(g.family + 's');
          party = { g, t0: t + (still ? 0 : 850), sparks: [...Array(Math.max(40, g.stars.length * 3))].map(() => ({ a: r() * 6.283, v: 60 + r() * 160, s: r() * 1.6 + 0.6 })) };
          P.onCelebrate?.(g);
        }
      }
      if (flight) {
        const q = Math.min(1, (t - flight.t0) / flight.dur);
        const e = ease(q);
        cam.x = flight.from.x + (flight.to.x - flight.from.x) * e;
        cam.y = flight.from.y + (flight.to.y - flight.from.y) * e;
        cam.z = flight.from.z * Math.pow(flight.to.z / flight.from.z, e);
        if (q >= 1) flight = null;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const bg = ctx.createLinearGradient(0, 0, 0, H);
      bg.addColorStop(0, '#1d2142');
      bg.addColorStop(0.55, '#141737');
      bg.addColorStop(1, '#0b0d26');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, W, H);
      // Field stars drift slower than the map, for depth.
      const pz = Math.pow(cam.z, 0.35) * 0.9;
      for (const f of field()) {
        const x = (f.x - cam.x * 0.6) * pz + W / 2;
        const y = (f.y - cam.y * 0.6) * pz + CY;
        if (x < -2 || y < -2 || x > W + 2 || y > H + 2) continue;
        ctx.globalAlpha = f.a;
        ctx.fillStyle = f.c;
        ctx.fillRect(x, y, f.s, f.s);
      }
      ctx.globalAlpha = 1;
      const k = Math.max(0.32, Math.min(1.3, Math.sqrt(cam.z)));
      const T = party ? (t - party.t0) / 1000 : -1;
      ctx.textAlign = 'center';
      for (const g of P.groups) {
        const [gx, gy] = toScreen(g.cx, g.cy);
        const reach = (g.r + 60) * cam.z;
        if (gx < -reach || gy < -reach || gx > W + reach || gy > H + reach) continue;
        if (!P.visible.has(g.family)) {
          if (g.family === P.next) {
            const rr = 120 * cam.z;
            const hz = ctx.createRadialGradient(gx, gy, 0, gx, gy, rr);
            hz.addColorStop(0, 'rgba(140,160,255,0.10)');
            hz.addColorStop(1, 'rgba(140,160,255,0)');
            ctx.fillStyle = hz;
            ctx.beginPath();
            ctx.arc(gx, gy, rr, 0, 7);
            ctx.fill();
            if (cam.z < 1.4) {
              ctx.fillStyle = 'rgba(140,147,201,0.6)';
              ctx.font = '700 12px Nunito, sans-serif';
              ctx.fillText('Still to find', gx, gy + 4);
            }
          }
          continue;
        }
        const inParty = party?.g === g;
        const done = P.complete.has(g.family);
        if (done) {
          const prog = inParty ? Math.max(0, Math.min(1, (T - 0.7) / 1.1)) : 1;
          const nE = g.edges.length * prog;
          ctx.strokeStyle = 'rgba(255,214,110,0.55)';
          ctx.lineWidth = Math.max(1, 1.4 * Math.sqrt(cam.z));
          ctx.lineCap = 'round';
          ctx.beginPath();
          g.edges.forEach(([u, v], i) => {
            if (i >= nE) return;
            const f = Math.min(1, nE - i);
            const [x1, y1] = toScreen(g.stars[u].x, g.stars[u].y);
            const [x2, y2] = toScreen(g.stars[v].x, g.stars[v].y);
            ctx.moveTo(x1, y1);
            ctx.lineTo(x1 + (x2 - x1) * f, y1 + (y2 - y1) * f);
          });
          ctx.stroke();
        }
        g.stars.forEach((s, i) => {
          const [x, y] = toScreen(s.x, s.y);
          if (x < -40 || y < -40 || x > W + 40 || y > H + 40) return;
          const lv = P.level(s.cardId);
          let fl = 0;
          if (inParty && T > 0) fl = Math.max(0, 1 - Math.abs(T - (i / g.stars.length) * 1.1) * 4);
          drawStar(ctx, x, y, lv, t, s.phase, k, fl, still);
          if (cam.z > 1.7 && lv >= 1) {
            ctx.fillStyle = lv >= 3 ? 'rgba(255,246,229,0.85)' : 'rgba(201,204,235,0.55)';
            ctx.font = `700 ${11 + Math.min(4, (cam.z - 1.7) * 2)}px Nunito, sans-serif`;
            ctx.fillText(P.prompt(s.cardId), x, y + 9 * k + 14);
          }
        });
        if (inParty && T > 1.7 && T < 3.4 && !still) {
          const q = T - 1.7;
          ctx.strokeStyle = `rgba(255,214,110,${0.5 * (1 - q / 1.7)})`;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(gx, gy, (g.r * 1.1 + q * 140) * cam.z, 0, 7);
          ctx.stroke();
          ctx.globalAlpha = Math.max(0, 1 - q / 1.7);
          ctx.fillStyle = '#ffe6a0';
          party!.sparks.forEach((sp, j) => {
            const st = g.stars[j % g.stars.length];
            const [sx, sy] = toScreen(st.x, st.y);
            const d = sp.v * 0.25 * (1 - (1 - q / 1.7) ** 2) * Math.min(1.6, cam.z);
            ctx.beginPath();
            ctx.arc(sx + Math.cos(sp.a) * d, sy + Math.sin(sp.a) * d, sp.s, 0, 7);
            ctx.fill();
          });
          ctx.globalAlpha = 1;
        }
        // Names when zoomed out, but not so far out that they pile up.
        if (cam.z < 1.25 && cam.z > 0.3) {
          ctx.globalAlpha = Math.min(1, (1.25 - cam.z) * 3, (cam.z - 0.3) * 6) * (done ? 1 : 0.75);
          ctx.fillStyle = done ? '#ffc94a' : '#c9cceb';
          const fs = Math.max(10, Math.min(1, cam.z / 0.7) * (done ? 15 : 13));
          ctx.font = `800 ${fs}px 'Bricolage Grotesque', Nunito, sans-serif`;
          ctx.fillText(P.name(g, done), gx, (Math.max(...g.stars.map((st) => st.y)) - cam.y) * cam.z + CY + 22);
          ctx.globalAlpha = 1;
        }
      }
      // Glim keeps watch beside tonight's stars.
      const tg = byFamily(P.tonight);
      if (tg) {
        const [x, y0] = toScreen(tg.cx + tg.r * 0.95, tg.cy - tg.r * 1.1);
        const y = y0 + (still ? 0 : Math.sin(t / 600) * 4);
        const gl = ctx.createRadialGradient(x, y, 0, x, y, 22);
        gl.addColorStop(0, 'rgba(255,201,74,0.9)');
        gl.addColorStop(0.25, 'rgba(255,201,74,0.35)');
        gl.addColorStop(1, 'rgba(255,201,74,0)');
        ctx.fillStyle = gl;
        ctx.beginPath();
        ctx.arc(x, y, 22, 0, 7);
        ctx.fill();
        ctx.fillStyle = 'rgba(201,204,235,0.55)';
        ctx.beginPath();
        ctx.ellipse(x - 5, y - 6, 5, 3, -0.5, 0, 7);
        ctx.ellipse(x + 5, y - 6, 5, 3, 0.5, 0, 7);
        ctx.fill();
        ctx.fillStyle = '#ffe39a';
        ctx.beginPath();
        ctx.arc(x, y, 3.5, 0, 7);
        ctx.fill();
      }
      if (party && T > 4) {
        party = null;
        topInset = 64;
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);

    // Drag to pan, pinch or scroll to zoom, double-tap to zoom in.
    const pts = new Map<number, { x: number; y: number }>();
    const zoomAt = (sx: number, sy: number, f: number) => {
      const wx = (sx - W / 2) / cam.z + cam.x;
      const wy = (sy - CY) / cam.z + cam.y;
      cam.z = clampZ(cam.z * f);
      cam.x = wx - (sx - W / 2) / cam.z;
      cam.y = wy - (sy - CY) / cam.z;
    };
    const limit = () => {
      const e = extent();
      cam.x = Math.max(-e, Math.min(e, cam.x));
      cam.y = Math.max(-e, Math.min(e, cam.y));
    };
    const down = (e: PointerEvent) => {
      canvas.setPointerCapture?.(e.pointerId);
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      flight = null;
    };
    const move = (e: PointerEvent) => {
      if (!pts.has(e.pointerId)) return;
      const prev = [...pts.values()];
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const now = [...pts.values()];
      if (now.length === 1) {
        cam.x -= (now[0].x - prev[0].x) / cam.z;
        cam.y -= (now[0].y - prev[0].y) / cam.z;
      } else {
        const d0 = Math.hypot(prev[0].x - prev[1].x, prev[0].y - prev[1].y);
        const d1 = Math.hypot(now[0].x - now[1].x, now[0].y - now[1].y);
        const r = canvas.getBoundingClientRect();
        if (d0 > 0) zoomAt((now[0].x + now[1].x) / 2 - r.left, (now[0].y + now[1].y) / 2 - r.top, d1 / d0);
      }
      limit();
    };
    const up = (e: PointerEvent) => pts.delete(e.pointerId);
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = canvas.getBoundingClientRect();
      zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * 0.0015));
    };
    const dbl = (e: MouseEvent) => {
      const r = canvas.getBoundingClientRect();
      const sx = e.clientX - r.left;
      const sy = e.clientY - r.top;
      flyTo((sx - W / 2) / cam.z + cam.x, (sy - CY) / cam.z + cam.y, cam.z * 2, 500);
    };
    canvas.addEventListener('pointerdown', down);
    canvas.addEventListener('pointermove', move);
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('pointercancel', up);
    canvas.addEventListener('wheel', wheel, { passive: false });
    canvas.addEventListener('dblclick', dbl);
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(fit) : null;
    ro?.observe(canvas);
    return () => {
      cancelAnimationFrame(raf);
      ro?.disconnect();
      canvas.removeEventListener('pointerdown', down);
      canvas.removeEventListener('pointermove', move);
      canvas.removeEventListener('pointerup', up);
      canvas.removeEventListener('pointercancel', up);
      canvas.removeEventListener('wheel', wheel);
      canvas.removeEventListener('dblclick', dbl);
      api.current = null;
    };
  }, []);

  const lit = p.groups.reduce((n, g) => n + g.stars.filter((s) => p.level(s.cardId) >= 3).length, 0);
  return (
    <div class="star-map">
      <canvas ref={cv} data-testid="sky-map" role="img" aria-label={`Your sky: ${lit} stars shining. Drag to look around, pinch to zoom.`} />
      <div class="map-zoom">
        <button type="button" aria-label="Zoom in" data-testid="zoom-in" onClick={() => api.current?.zoom(1.8)}>
          +
        </button>
        <button type="button" aria-label="Zoom out" data-testid="zoom-out" onClick={() => api.current?.zoom(1 / 1.8)}>
          −
        </button>
        <button type="button" aria-label="Tonight's stars" data-testid="zoom-home" onClick={() => api.current?.home()}>
          <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
            <circle cx="9" cy="9" r="7" fill="none" stroke="currentColor" stroke-width="2" />
            <circle cx="9" cy="9" r="2.5" fill="currentColor" />
          </svg>
        </button>
      </div>
    </div>
  );
}

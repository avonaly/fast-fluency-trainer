// Optional picture after a miss: an array of stars for ×, ten-frames for + and −.
import { starPoints } from './Sky';

export type Parsed = { a: number; op: '×' | '+' | '−'; b: number };

export function parsePrompt(prompt: string): Parsed | null {
  const m = /^\s*(\d+)\s*([×x*+−-])\s*(\d+)\s*$/.exec(prompt);
  if (!m) return null;
  const op = m[2] === '+' ? '+' : m[2] === '−' || m[2] === '-' ? '−' : '×';
  return { a: Number(m[1]), op, b: Number(m[3]) };
}

export function hasHint(prompt: string): boolean {
  const p = parsePrompt(prompt);
  if (!p) return false;
  if (p.op === '×') return p.a <= 12 && p.b <= 12;
  if (p.op === '+') return p.a + p.b <= 20;
  return p.a <= 20 && p.b <= p.a;
}

// Two colours that read on the night sky: gold stars and pale-blue stars.
const BLUE = 'var(--sky-muted)';
const ORANGE = 'var(--gold)';
const EMPTY = 'var(--hint-empty)';

function DotArray({ rows, cols }: { rows: number; cols: number }) {
  const cell = 22;
  const gap = (i: number) => Math.floor(i / 5) * 6; // little gap every 5, to help counting
  const w = cols * cell + gap(cols - 1) + 4;
  const h = rows * cell + gap(rows - 1) + 4;
  const dots = [];
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++)
      dots.push(
        <polygon
          key={`${r}-${c}`}
          points={starPoints(2 + c * cell + gap(c) + cell / 2, 2 + r * cell + gap(r) + cell / 2, cell * 0.46)}
          fill={r % 2 ? BLUE : ORANGE}
          stroke-linejoin="round"
        />,
      );
  return (
    <svg viewBox={`0 0 ${w} ${h}`} width={Math.min(300, w * 1.2)} role="img" aria-label={`${rows} rows of ${cols}`}>
      {dots}
    </svg>
  );
}

/** Two ten-frames (2 × 5 each) filled with up to 20 coloured dots. */
function TenFrames({ fills }: { fills: { n: number; color: string; crossed?: boolean }[] }) {
  const cell = 28;
  const frameW = 5 * cell;
  const frames = 2;
  const w = frames * frameW + 16 + 4;
  const h = 2 * cell + 4;
  const slots: { color: string; crossed?: boolean }[] = [];
  for (const f of fills) for (let i = 0; i < f.n; i++) slots.push({ color: f.color, crossed: f.crossed });
  const items = [];
  for (let i = 0; i < 20; i++) {
    const frame = Math.floor(i / 10);
    const k = i % 10;
    const x = 2 + frame * (frameW + 16) + (k % 5) * cell;
    const y = 2 + Math.floor(k / 5) * cell;
    const s = slots[i];
    items.push(<rect key={`r${i}`} x={x} y={y} width={cell} height={cell} fill="none" stroke="var(--hint-frame)" stroke-width="1.5" />);
    if (s) {
      items.push(<circle key={`c${i}`} cx={x + cell / 2} cy={y + cell / 2} r={cell * 0.36} fill={s.crossed ? EMPTY : s.color} stroke={s.crossed ? 'var(--hint-cross-line)' : 'none'} />);
      if (s.crossed)
        items.push(
          <path key={`x${i}`} d={`M${x + 8} ${y + 8}L${x + cell - 8} ${y + cell - 8}M${x + cell - 8} ${y + 8}L${x + 8} ${y + cell - 8}`} stroke="var(--hint-cross)" stroke-width="2" />,
        );
    }
  }
  return (
    <svg viewBox={`0 0 ${w} ${h}`} width={Math.min(320, w * 1.1)} role="img">
      {items}
    </svg>
  );
}

export function Hint({ prompt, answer }: { prompt: string; answer: number }) {
  const p = parsePrompt(prompt);
  if (!p) return null;
  if (p.op === '×') {
    return (
      <div class="hint">
        <DotArray rows={p.a} cols={p.b} />
        <div>
          {p.a} rows of {p.b} make {answer}
        </div>
        {p.a !== p.b && (
          <div>
            {p.b} × {p.a} = {answer} too
          </div>
        )}
      </div>
    );
  }
  if (p.op === '+') {
    const bridges = p.a < 10 && p.a + p.b > 10;
    return (
      <div class="hint">
        <TenFrames fills={[{ n: p.a, color: BLUE }, { n: p.b, color: ORANGE }]} />
        <div>{bridges ? `Fill up to 10, then ${p.a + p.b - 10} more` : `${p.a} and ${p.b} make ${answer}`}</div>
      </div>
    );
  }
  return (
    <div class="hint">
      <TenFrames fills={[{ n: p.a - p.b, color: BLUE }, { n: p.b, color: ORANGE, crossed: true }]} />
      <div>
        {p.a} take away {p.b} leaves {answer}
      </div>
    </div>
  );
}

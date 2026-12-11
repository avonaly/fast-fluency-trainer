import { useRef, useState } from 'preact/hooks';

/**
 * The parent gate: a small, faint gear that only opens when held for
 * `ms`. A child tapping it does nothing. (Not a security feature; an
 * arithmetic question would be a poor gate for a child learning arithmetic.)
 */
export function HoldButton({ ms = 2000, onHold, dot }: { ms?: number; onHold: () => void; dot?: boolean }) {
  const [progress, setProgress] = useState(0);
  const timer = useRef<number | null>(null);
  const start = useRef(0);

  const stop = () => {
    if (timer.current) cancelAnimationFrame(timer.current);
    timer.current = null;
    setProgress(0);
  };
  const tick = () => {
    const p = Math.min(1, (performance.now() - start.current) / ms);
    setProgress(p);
    if (p >= 1) {
      stop();
      onHold();
    } else timer.current = requestAnimationFrame(tick);
  };
  const r = 19;
  const c = 2 * Math.PI * r;
  return (
    <button
      type="button"
      class="gear"
      aria-label="Grown-ups: press and hold"
      data-testid="parent-gate"
      onPointerDown={(e) => {
        e.preventDefault();
        start.current = performance.now();
        timer.current = requestAnimationFrame(tick);
      }}
      onPointerUp={stop}
      onPointerLeave={stop}
      onPointerCancel={stop}
      onContextMenu={(e) => e.preventDefault()}
    >
      <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">
        <path fill="currentColor" fill-rule="evenodd" d="M10.17 4.62L10.82 2.07L13.18 2.07L13.83 4.62L15.92 5.49L18.19 4.15L19.85 5.81L18.51 8.08L19.38 10.17L21.93 10.82L21.93 13.18L19.38 13.83L18.51 15.92L19.85 18.19L18.19 19.85L15.92 18.51L13.83 19.38L13.18 21.93L10.82 21.93L10.17 19.38L8.08 18.51L5.81 19.85L4.15 18.19L5.49 15.92L4.62 13.83L2.07 13.18L2.07 10.82L4.62 10.17L5.49 8.08L4.15 5.81L5.81 4.15L8.08 5.49ZM8.8 12a3.2 3.2 0 1 0 6.4 0a3.2 3.2 0 1 0 -6.4 0Z" />
      </svg>
      {progress > 0 && (
        <svg class="ring" viewBox="0 0 44 44" aria-hidden="true">
          <circle cx="22" cy="22" r={r} fill="none" stroke="currentColor" style={{ color: 'var(--accent)' }} stroke-width="3" stroke-dasharray={`${c * progress} ${c}`} transform="rotate(-90 22 22)" />
        </svg>
      )}
      {dot && <span class="dot" />}
    </button>
  );
}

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
        <path
          fill="currentColor"
          d="M19.4 13a7.6 7.6 0 0 0 0-2l2.1-1.6-2-3.5-2.5 1a7.4 7.4 0 0 0-1.7-1l-.4-2.7h-4l-.4 2.7a7.4 7.4 0 0 0-1.7 1l-2.5-1-2 3.5L4.6 11a7.6 7.6 0 0 0 0 2l-2.1 1.6 2 3.5 2.5-1c.5.4 1.1.7 1.7 1l.4 2.7h4l.4-2.7c.6-.3 1.2-.6 1.7-1l2.5 1 2-3.5zM12 15.5a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7z"
        />
      </svg>
      {progress > 0 && (
        <svg class="ring" viewBox="0 0 44 44" aria-hidden="true">
          <circle cx="22" cy="22" r={r} fill="none" stroke="#4a7fd4" stroke-width="3" stroke-dasharray={`${c * progress} ${c}`} transform="rotate(-90 22 22)" />
        </svg>
      )}
      {dot && <span class="dot" />}
    </button>
  );
}

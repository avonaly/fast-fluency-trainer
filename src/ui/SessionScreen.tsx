import type { ComponentChildren } from 'preact';
import { Teacup } from './Art';
import { HoldButton } from './HoldButton';

// Pieces shared by the study screen and number-pad practice.

/** Pause button, progress bar and the parent gate. */
export function SessionBar({
  done,
  total,
  paused,
  onPause,
  onParent,
}: {
  done: number;
  total: number;
  paused: boolean;
  onPause: () => void;
  onParent: () => void;
}) {
  return (
    <div class="topbar">
      {paused ? (
        <div class="pause-slot" aria-hidden="true" />
      ) : (
        <button type="button" class="pause-btn" aria-label="Pause" data-testid="pause" onClick={onPause}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <rect x="6" y="4" width="4" height="16" rx="1.5" />
            <rect x="14" y="4" width="4" height="16" rx="1.5" />
          </svg>
        </button>
      )}
      <div class="progress" role="progressbar" aria-label="Session progress" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}>
        {/* Slid, not scaled, so the rounded end keeps its shape. */}
        <div style={{ transform: `translateX(${total ? (done / total) * 100 - 100 : -100}%)` }} />
      </div>
      <HoldButton onHold={onParent} />
    </div>
  );
}

export function PausedScreen({ onResume, children }: { onResume: () => void; children?: ComponentChildren }) {
  return (
    <div class="center" data-testid="paused">
      <Teacup />
      <h1 class="title">Paused</h1>
      <button type="button" class="big-btn" data-testid="resume" onClick={onResume}>
        Continue
      </button>
      {children}
    </div>
  );
}

/** The typed answer. The tick sits outside the text flow, so the digits don't move when it appears. */
export function AnswerBox({ value, state }: { value: string; state?: 'correct' | 'retry' }) {
  return (
    <div class={`answer ${value ? '' : 'empty'} ${state ?? ''}`} data-testid="answer">
      {value}
      {state === 'correct' && (
        <span class="tick" role="img" aria-label="correct">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M5 12.5l4.5 4.500L19 7.5" />
          </svg>
        </span>
      )}
    </div>
  );
}

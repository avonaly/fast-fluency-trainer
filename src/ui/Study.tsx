import { useEffect, useRef, useState } from 'preact/hooks';
import type { Controller } from '../app/controller';
import { INTERRUPTION_MS } from '../core/rating';
import type { Card } from '../core/types';
import { Hint, hasHint } from './Hint';
import { HoldButton } from './HoldButton';
import { NumberPad } from './NumberPad';

const CORRECT_MS = 650;
const MISS_MS = 3000;

type Phase = 'card' | 'correct' | 'miss';

export function Study({
  c,
  initialPaused = false,
  onDone,
  onParent,
  onStale,
}: {
  c: Controller;
  initialPaused?: boolean;
  onDone: () => void;
  onParent: () => void;
  onStale: () => void;
}) {
  const session = c.session!;
  const [paused, setPaused] = useState(initialPaused);
  const [card, setCard] = useState<Card | null>(() => (initialPaused ? null : c.nextCard()));
  const [input, setInput] = useState('');
  const [phase, setPhase] = useState<Phase>('card');
  const [hint, setHint] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const busy = useRef(false);
  const pausedRef = useRef(initialPaused);

  useEffect(() => () => window.clearTimeout(timer.current), []);
  useEffect(() => {
    if (!card && !paused) onDone();
  }, [card, paused]);

  const pause = () => {
    window.clearTimeout(timer.current);
    c.pauseSession();
    pausedRef.current = true;
    setPaused(true);
    setInput('');
    setHint(false);
    setPhase('card');
    busy.current = false;
  };

  const resume = () => {
    if (c.isSessionStale()) {
      onStale();
      return;
    }
    pausedRef.current = false;
    setPaused(false);
    setCard(c.nextCard());
  };

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        pause();
      } else if (document.visibilityState === 'visible' && c.isSessionStale()) {
        onStale();
      }
    };
    const onPageHide = () => pause();
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onPageHide);
    };
  }, [c, session]);

  useEffect(() => {
    if (paused || !card || phase !== 'card') return;
    const id = window.setTimeout(() => {
      if (!busy.current) pause();
    }, INTERRUPTION_MS);
    return () => window.clearTimeout(id);
  }, [paused, card, phase]);

  const advance = () => {
    window.clearTimeout(timer.current);
    setInput('');
    setHint(false);
    setPhase('card');
    busy.current = false;
    setCard(c.nextCard());
  };

  const submit = async () => {
    if (busy.current || pausedRef.current || !card || !input) return;
    busy.current = true;
    const { attempt } = await c.answer(Number(input));
    if (pausedRef.current) return;
    if (attempt.correct) {
      setPhase('correct');
      timer.current = window.setTimeout(advance, CORRECT_MS);
    } else {
      setPhase('miss');
      timer.current = window.setTimeout(advance, MISS_MS);
    }
  };

  const showHint = (e: Event) => {
    e.stopPropagation();
    window.clearTimeout(timer.current); // stay until tapped
    setHint(true);
  };

  if (!card && !paused) return null;
  const { done, total } = session.progress;
  return (
    <div class="screen">
      <div class="topbar">
        {paused ? (
          <div class="pause-slot" aria-hidden="true" />
        ) : (
          <button type="button" class="pause-btn" aria-label="Pause" data-testid="pause" onClick={pause}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <rect x="6" y="4" width="4" height="16" rx="1.5" />
              <rect x="14" y="4" width="4" height="16" rx="1.5" />
            </svg>
          </button>
        )}
        <div class="progress" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}>
          <div style={{ transform: `scaleX(${total ? done / total : 0})` }} />
        </div>
        <HoldButton onHold={onParent} />
      </div>
      {paused ? (
        <div class="center" data-testid="paused">
          <svg class="pause-art" width="72" height="72" viewBox="0 0 64 64" fill="none" aria-hidden="true">
            <path d="M23 19c0-3 2-4 2-7M32 18c0-3 2-4 2-7M41 19c0-3 2-4 2-7" stroke="var(--muted)" stroke-width="2.5" stroke-linecap="round" opacity="0.65" />
            <path d="M16 26h28v13c0 8.284-6.268 15-14 15s-14-6.716-14-15V26Z" fill="var(--gentle-bg)" stroke="var(--gentle)" stroke-width="3" stroke-linejoin="round" />
            <path d="M44 30h4.5a5.5 5.5 0 0 1 0 11H44" stroke="var(--gentle)" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" />
            <path d="M12 56h36" stroke="var(--gentle)" stroke-width="3" stroke-linecap="round" />
          </svg>
          <h1 class="title">Paused</h1>
          <button type="button" class="big-btn" data-testid="resume" onClick={resume}>
            Continue
          </button>
        </div>
      ) : (
        <div class="study">
          <div class="prompt-area">
            <div class="prompt" data-testid="prompt">
              {card!.prompt}
            </div>
            <div class={`answer ${input ? '' : 'empty'} ${phase === 'correct' ? 'correct' : ''}`} data-testid="answer">
              {input}
              {phase === 'correct' && <span aria-label="correct">&nbsp;✓</span>}
            </div>
          </div>
          <NumberPad value={input} onChange={setInput} onEnter={submit} disabled={phase !== 'card'} />
          {phase === 'miss' && (
            <div class="miss" data-testid="miss" onClick={advance}>
              <div class="fact">
                {card!.prompt} = <b>{card!.answer}</b>
              </div>
              {hint ? (
                <>
                  <Hint prompt={card!.prompt} answer={card!.answer} />
                  <button type="button" class="soft-btn" onClick={advance}>
                    OK
                  </button>
                </>
              ) : (
                <div class="row">
                  {hasHint(card!.prompt) && (
                    <button type="button" class="soft-btn" onClick={showHint}>
                      Show me
                    </button>
                  )}
                  <button type="button" class="soft-btn" onClick={advance}>
                    OK
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

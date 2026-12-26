import { useEffect, useRef, useState } from 'preact/hooks';
import type { Controller } from '../app/controller';
import { INTERRUPTION_MS } from '../core/rating';
import type { Card } from '../core/types';
import { Hint, hasHint } from './Hint';
import { NumberPad } from './NumberPad';
import { AnswerBox, PausedScreen, SessionBar } from './SessionScreen';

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
      <SessionBar done={done} total={total} paused={paused} onPause={pause} onParent={onParent} />
      {paused ? (
        <PausedScreen onResume={resume} />
      ) : (
        <div class="study">
          <div class="prompt-area">
            <div class="prompt" data-testid="prompt">
              {card!.prompt}
            </div>
            <AnswerBox value={input} state={phase === 'correct' ? 'correct' : undefined} />
          </div>
          <NumberPad value={input} onChange={setInput} onEnter={submit} disabled={phase !== 'card'} />
          {phase === 'miss' && (
            <div class="miss" data-testid="miss" onClick={advance}>
              <div class="miss-main">
                <div class="fact">
                  {card!.prompt} = <b>{card!.answer}</b>
                </div>
                {hint && <Hint prompt={card!.prompt} answer={card!.answer} />}
              </div>
              {/* Where the number pad was, so the thumb is already there. */}
              <div class="row">
                {!hint && hasHint(card!.prompt) && (
                  <button type="button" class="soft-btn" onClick={showHint}>
                    Show me
                  </button>
                )}
                <button type="button" class="soft-btn primary" onClick={advance}>
                  OK
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

import { useEffect, useRef, useState } from 'preact/hooks';
import type { Controller } from '../app/controller';
import type { Card } from '../core/types';
import { Hint, hasHint } from './Hint';
import { HoldButton } from './HoldButton';
import { NumberPad } from './NumberPad';

const CORRECT_MS = 650;
const MISS_MS = 3000;

type Phase = 'card' | 'correct' | 'miss';

export function Study({ c, onDone, onParent }: { c: Controller; onDone: () => void; onParent: () => void }) {
  const session = c.session!;
  const [card, setCard] = useState<Card | null>(() => session.next());
  const [input, setInput] = useState('');
  const [phase, setPhase] = useState<Phase>('card');
  const [hint, setHint] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const busy = useRef(false);

  useEffect(() => () => window.clearTimeout(timer.current), []);
  useEffect(() => {
    if (!card) onDone();
  }, [card]);

  const advance = () => {
    window.clearTimeout(timer.current);
    setInput('');
    setHint(false);
    setPhase('card');
    busy.current = false;
    setCard(session.next());
  };

  const submit = async () => {
    if (busy.current || !card || !input) return;
    busy.current = true;
    const { attempt } = await c.answer(Number(input));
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

  if (!card) return null;
  const { done, total } = session.progress;
  return (
    <div class="screen">
      <div class="topbar">
        <div class="progress" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}>
          <div style={{ transform: `scaleX(${total ? done / total : 0})` }} />
        </div>
        <HoldButton onHold={onParent} />
      </div>
      <div class="study">
        <div class="prompt-area">
          <div class="prompt" data-testid="prompt">
            {card.prompt}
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
              {card.prompt} = <b>{card.answer}</b>
            </div>
            {hint ? (
              <>
                <Hint prompt={card.prompt} answer={card.answer} />
                <button type="button" class="soft-btn" onClick={advance}>
                  OK
                </button>
              </>
            ) : (
              <div class="row">
                {hasHint(card.prompt) && (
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
    </div>
  );
}

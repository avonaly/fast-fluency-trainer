import { useEffect, useRef, useState } from 'preact/hooks';
import { generatePadNumbers, PadPracticeSession, type PadCalibration } from '../core/padPractice';
import { INTERRUPTION_MS } from '../core/rating';
import { Star } from './Art';
import { HoldButton } from './HoldButton';
import { NumberPad } from './NumberPad';
import { AnswerBox, PausedScreen, SessionBar } from './SessionScreen';

const CORRECT_MS = 650;
const RETRY_MS = 650;

type Phase = 'prompt' | 'correct' | 'retry';

export function PadPractice({
  onComplete,
  onDone,
  onParent,
  rng,
}: {
  onComplete: (cal: PadCalibration) => void;
  onDone: () => void;
  onParent: () => void;
  rng?: () => number;
}) {
  const sessionRef = useRef<PadPracticeSession | null>(null);
  if (!sessionRef.current) {
    sessionRef.current = new PadPracticeSession(generatePadNumbers(rng), () => performance.now(), rng);
  }
  const [paused, setPaused] = useState(false);
  const [prompt, setPrompt] = useState<number | null>(() => sessionRef.current!.next());
  const [input, setInput] = useState('');
  const [phase, setPhase] = useState<Phase>('prompt');
  const [doneCount, setDoneCount] = useState<number | null>(null);

  const timer = useRef<number | undefined>(undefined);
  const busy = useRef(false);
  const pausedRef = useRef(false);
  const doneCountRef = useRef<number | null>(null);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  const finishRun = () => {
    const cal = sessionRef.current!.summarize(new Date());
    onComplete(cal);
    doneCountRef.current = cal.totalPrompts;
    setDoneCount(cal.totalPrompts);
    setPrompt(null);
    setInput('');
    setPhase('prompt');
    busy.current = false;
  };

  const pause = () => {
    if (doneCountRef.current !== null || pausedRef.current) return;
    window.clearTimeout(timer.current);
    const s = sessionRef.current!;
    if (s.finished) {
      finishRun();
      return;
    }
    s.pause();
    pausedRef.current = true;
    setPaused(true);
    setInput('');
    setPhase('prompt');
    busy.current = false;
  };

  const resume = () => {
    pausedRef.current = false;
    setPaused(false);
    setPrompt(sessionRef.current!.next());
  };

  const restart = () => {
    window.clearTimeout(timer.current);
    sessionRef.current = new PadPracticeSession(generatePadNumbers(rng), () => performance.now(), rng);
    doneCountRef.current = null;
    pausedRef.current = false;
    setDoneCount(null);
    setPaused(false);
    setInput('');
    setPhase('prompt');
    busy.current = false;
    setPrompt(sessionRef.current.next());
  };

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') pause();
    };
    const onPageHide = () => pause();
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onPageHide);
    };
  }, []);

  useEffect(() => {
    if (paused || doneCount !== null || prompt === null || phase !== 'prompt') return;
    const id = window.setTimeout(() => {
      if (!busy.current) pause();
    }, INTERRUPTION_MS);
    return () => window.clearTimeout(id);
  }, [paused, doneCount, prompt, phase]);

  const handleKey = (k: string, prevValue: string) => {
    if (phase !== 'prompt' || pausedRef.current) return;
    if (k === 'back') sessionRef.current!.onBackspace();
    else sessionRef.current!.onDigit(prevValue);
  };

  const submit = () => {
    if (busy.current || pausedRef.current || prompt === null || !input) return;
    busy.current = true;
    const res = sessionRef.current!.submit(Number(input));
    if (res.correct) {
      setPhase('correct');
      timer.current = window.setTimeout(() => {
        if (pausedRef.current) return;
        if (res.done) {
          finishRun();
        } else {
          setInput('');
          setPhase('prompt');
          busy.current = false;
          setPrompt(sessionRef.current!.next());
        }
      }, CORRECT_MS);
    } else {
      setPhase('retry');
      timer.current = window.setTimeout(() => {
        if (pausedRef.current) return;
        setInput('');
        setPhase('prompt');
        busy.current = false;
      }, RETRY_MS);
    }
  };

  if (doneCount !== null) {
    return (
      <div class="screen">
        <div class="topbar">
          <div style={{ flex: 1 }} />
          <HoldButton onHold={onParent} />
        </div>
        <div class="center" data-testid="pad-done">
          <Star />
          <h1 class="title">Well done!</h1>
          <p class="sub">{doneCount === 1 ? 'You typed 1 number.' : `You typed ${doneCount} numbers.`}</p>
          <button type="button" class="big-btn" data-testid="pad-finish" onClick={onDone}>
            Finish
          </button>
          <button type="button" class="soft-btn" data-testid="pad-again" onClick={restart}>
            Practise again
          </button>
        </div>
      </div>
    );
  }

  const { done, total } = sessionRef.current.progress;
  return (
    <div class="screen">
      <SessionBar done={done} total={total} paused={paused} onPause={pause} onParent={onParent} />
      {paused ? (
        <PausedScreen onResume={resume}>
          <button type="button" class="link-btn" data-testid="pad-stop" onClick={onDone}>
            Back to start
          </button>
        </PausedScreen>
      ) : (
        <div class="study">
          <div class="prompt-area">
            <div class="pad-cue" data-testid="pad-cue">
              {phase === 'retry' ? 'Try again' : 'Type the number'}
            </div>
            <div class="prompt" data-testid="prompt">
              {prompt}
            </div>
            <AnswerBox value={input} state={phase === 'prompt' ? undefined : phase} />
          </div>
          <NumberPad value={input} onChange={setInput} onKey={handleKey} onEnter={submit} disabled={phase !== 'prompt'} />
        </div>
      )}
    </div>
  );
}

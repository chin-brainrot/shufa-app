import { useEffect, useMemo, useState } from 'preact/hooks';
import { glyphImageUrl, isCjkChar, isLightPaperWork, loadWorkGlyphs } from '../lib/data';
import { useInkCenter } from '../lib/inkCenter';
import { navigate } from '../lib/router';
import { toggleInList, useList } from '../lib/storage';
import { useToast } from '../lib/useToast';
import { SCRIPT_LABELS, type AppData, type ReaderGlyph, type ScriptCode } from '../types';
import { GridOverlay } from './GridOverlay';

type FlashMode = 'quiz' | 'flip';

interface DeckCard {
  workId: string;
  seq: number;
  char: string;
  page: number;
  script: ScriptCode;
  prevSeq?: number;
  nextSeq?: number;
}

const FLASH_SCRIPTS: ScriptCode[] = ['cao', 'zhuan', 'li', 'xing', 'wei', 'kai'];
const MAX_SAMPLE_WORKS = 6;

function pickRandom<T>(arr: T[], count: number): T[] {
  const copy = arr.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy.slice(0, count);
}

export function FlashcardPanel({ data }: { data: AppData }) {
  const [script, setScript] = useState<ScriptCode>('cao');
  const [workIdFilter, setWorkIdFilter] = useState<string>('all');
  const [mode, setMode] = useState<FlashMode>('quiz');
  const [showGrid, setShowGrid] = useState<boolean>(true);
  const [deckSeed, setDeckSeed] = useState<number>(0);

  const [deck, setDeck] = useState<DeckCard[]>([]);
  const [distinctChars, setDistinctChars] = useState<string[]>([]);
  const [loading, setLoading] = useState<boolean>(false);

  const [cardIndex, setCardIndex] = useState<number>(0);
  const [choices, setChoices] = useState<string[]>([]);
  const [pickedChoice, setPickedChoice] = useState<string | null>(null);
  const [revealed, setRevealed] = useState<boolean>(false);
  const [showContextHint, setShowContextHint] = useState<boolean>(false);

  const [answered, setAnswered] = useState<number>(0);
  const [correct, setCorrect] = useState<number>(0);
  const [streak, setStreak] = useState<number>(0);

  const favorites = useList('favorites');
  const practice = useList('practice');
  const { toast, showToast } = useToast(1800);

  const availableScripts = useMemo(() => {
    const set = new Set<ScriptCode>();
    for (const w of data.works) {
      for (const s of w.scripts) set.add(s);
    }
    return FLASH_SCRIPTS.filter((s) => set.has(s));
  }, [data.works]);

  const matchingWorks = useMemo(
    () => data.works.filter((w) => w.scripts.includes(script)),
    [data.works, script],
  );

  useEffect(() => {
    if (workIdFilter !== 'all' && !matchingWorks.some((w) => w.id === workIdFilter)) {
      setWorkIdFilter('all');
    }
  }, [script, matchingWorks, workIdFilter]);

  // Build shuffled flashcard deck from 1..6 works' glyphs.json
  useEffect(() => {
    const targets =
      workIdFilter === 'all'
        ? pickRandom(matchingWorks, MAX_SAMPLE_WORKS)
        : matchingWorks.filter((w) => w.id === workIdFilter);

    if (targets.length === 0) {
      setDeck([]);
      setDistinctChars([]);
      return;
    }

    let cancelled = false;
    setLoading(true);
    Promise.all(
      targets.map((w) =>
        loadWorkGlyphs(w.id)
          .then((f) => ({ workId: w.id, glyphs: f.glyphs }))
          .catch(() => ({ workId: w.id, glyphs: [] as ReaderGlyph[] })),
      ),
    ).then((files) => {
      if (cancelled) return;
      const cards: DeckCard[] = [];
      const charSet = new Set<string>();

      for (const f of files) {
        const visible = f.glyphs.filter((g) => !g.hidden && isCjkChar(g.char));
        for (let i = 0; i < visible.length; i++) {
          const g = visible[i];
          if (g.script !== script) continue;
          charSet.add(g.char);
          const prev = i > 0 && visible[i - 1].seq === g.seq - 1 ? visible[i - 1].seq : undefined;
          const next =
            i + 1 < visible.length && visible[i + 1].seq === g.seq + 1
              ? visible[i + 1].seq
              : undefined;
          cards.push({
            workId: f.workId,
            seq: g.seq,
            char: g.char,
            page: g.page,
            script: g.script,
            prevSeq: prev,
            nextSeq: next,
          });
        }
      }

      const shuffled = pickRandom(cards, cards.length);
      setDeck(shuffled);
      setDistinctChars(Array.from(charSet));
      setCardIndex(0);
      setPickedChoice(null);
      setRevealed(false);
      setShowContextHint(false);
      setLoading(false);
    });

    return () => {
      cancelled = true;
    };
  }, [script, workIdFilter, matchingWorks, deckSeed]);

  const current = deck[cardIndex];
  const currentWork = current ? data.workMap.get(current.workId) : undefined;
  const currentAuthor = currentWork ? data.authorMap.get(currentWork.author) : undefined;
  const lightPaper = isLightPaperWork(currentWork);
  const imgUrl = current ? glyphImageUrl(current.workId, current.seq) : '';
  const { imgRef, offset, onImageLoad } = useInkCenter(imgUrl, lightPaper);

  // Build 4 multiple-choice options whenever card changes
  useEffect(() => {
    if (!current) {
      setChoices([]);
      return;
    }
    const pool = distinctChars.filter((c) => c !== current.char);
    const distractors = pickRandom(pool, Math.min(3, pool.length));
    const mixed = pickRandom([current.char, ...distractors], 1 + distractors.length);
    setChoices(mixed);
    setPickedChoice(null);
    setRevealed(false);
    setShowContextHint(false);
  }, [current?.workId, current?.seq, distinctChars]);

  function nextCard() {
    if (deck.length === 0) return;
    if (cardIndex + 1 >= deck.length) {
      setDeckSeed((s) => s + 1);
    } else {
      setCardIndex((i) => i + 1);
    }
  }

  function chooseOption(ch: string) {
    if (!current || revealed) return;
    setPickedChoice(ch);
    setRevealed(true);
    setAnswered((n) => n + 1);
    if (ch === current.char) {
      setCorrect((c) => c + 1);
      setStreak((s) => s + 1);
    } else {
      setStreak(0);
    }
  }

  function markSelfGrade(knewIt: boolean) {
    if (!current) return;
    setAnswered((n) => n + 1);
    if (knewIt) {
      setCorrect((c) => c + 1);
      setStreak((s) => s + 1);
    } else {
      setStreak(0);
      const alreadyInPlan = practice.some((x) => x.work === current.workId && x.seq === current.seq);
      if (!alreadyInPlan) {
        toggleInList('practice', {
          char: current.char,
          work: current.workId,
          seq: current.seq,
          page: current.page,
          script: current.script,
        });
        showToast(`已將「${current.char}」加入練字清單`);
      }
    }
    nextCard();
  }

  // Keyboard shortcuts: 1-4 for options, Space/Enter to flip or advance
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
      if (mode === 'quiz' && !revealed && ['1', '2', '3', '4'].includes(e.key)) {
        const idx = Number(e.key) - 1;
        if (choices[idx]) {
          e.preventDefault();
          chooseOption(choices[idx]);
        }
      } else if (e.key === ' ' || e.key === 'Enter' || e.key === 'ArrowRight') {
        if (mode === 'flip' && !revealed) {
          e.preventDefault();
          setRevealed(true);
        } else if (mode === 'quiz' && revealed) {
          e.preventDefault();
          nextCard();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const inFav = Boolean(
    current && favorites.some((x) => x.work === current.workId && x.seq === current.seq),
  );
  const inPlan = Boolean(
    current && practice.some((x) => x.work === current.workId && x.seq === current.seq),
  );

  return (
    <div class="flashcard-wrap">
      <div class="flashcard-controls">
        <div class="chip-row-scroll" role="group" aria-label="識字書體">
          {availableScripts.map((s) => (
            <button
              key={s}
              type="button"
              class={`chip ${script === s ? 'active' : ''}`}
              onClick={() => setScript(s)}
            >
              {SCRIPT_LABELS[s]}
            </button>
          ))}
        </div>

        <div class="flashcard-subcontrols">
          <label class="works-sort" style={{ flex: 1, minWidth: '180px' }}>
            <span>範圍</span>
            <select
              value={workIdFilter}
              onChange={(e) => setWorkIdFilter((e.currentTarget as HTMLSelectElement).value)}
              style={{ width: '100%' }}
            >
              <option value="all">全部{SCRIPT_LABELS[script]}名帖隨機（共 {matchingWorks.length} 本）</option>
              {matchingWorks.map((w) => {
                const a = data.authorMap.get(w.author);
                return (
                  <option key={w.id} value={w.id}>
                    {a ? `${a.name}・` : ''}《{w.aliases[0] ?? w.title}》（{w.glyphCount} 字）
                  </option>
                );
              })}
            </select>
          </label>

          <div class="segmented" role="group" aria-label="練習模式">
            <button
              type="button"
              class={mode === 'quiz' ? 'active' : ''}
              onClick={() => {
                setMode('quiz');
                setRevealed(false);
                setPickedChoice(null);
              }}
            >
              四選一
            </button>
            <button
              type="button"
              class={mode === 'flip' ? 'active' : ''}
              onClick={() => {
                setMode('flip');
                setRevealed(false);
                setPickedChoice(null);
              }}
            >
              翻卡自測
            </button>
          </div>

          <button
            type="button"
            class={`chip ${showGrid ? 'active' : ''}`}
            onClick={() => setShowGrid((v) => !v)}
          >
            米字格
          </button>
        </div>
      </div>

      <div class="flashcard-scorebar">
        <span>
          答對 <strong>{correct}</strong> / {answered}
          {answered > 0 ? `（${Math.round((correct / answered) * 100)}%）` : ''}
        </span>
        <span>
          連勝 <strong>{streak}</strong>
        </span>
        <button
          type="button"
          class="chip"
          style={{ fontSize: '12px', padding: '2px 9px' }}
          onClick={() => {
            setDeckSeed((s) => s + 1);
            setAnswered(0);
            setCorrect(0);
            setStreak(0);
          }}
        >
          ↻ 重新洗牌
        </button>
      </div>

      {loading ? (
        <div class="state-box">
          <p>準備{SCRIPT_LABELS[script]}字卡中…</p>
        </div>
      ) : !current || !currentWork ? (
        <div class="state-box">
          <h3>此條件暫無可用字卡</h3>
          <p>請切換其他書體或字帖範圍。</p>
        </div>
      ) : (
        <div class="flashcard-card">
          <div class={`flashcard-stage ${lightPaper ? 'light-paper' : ''}`}>
            <img
              key={`${current.workId}-${current.seq}`}
              ref={imgRef}
              src={imgUrl}
              alt="待辨識書法單字"
              onLoad={onImageLoad}
              style={{
                transform: `translate(${offset.tx}%, ${offset.ty}%)`,
              }}
            />
            {showGrid && <GridOverlay mode="mi" inset="5%" />}
          </div>

          {(current.prevSeq || current.nextSeq) && (
            <div class="flashcard-context-row">
              {!showContextHint ? (
                <button
                  type="button"
                  class="chip"
                  style={{ fontSize: '12px', padding: '3px 10px' }}
                  onClick={() => setShowContextHint(true)}
                >
                  看原帖前後字行氣提示
                </button>
              ) : (
                <div class="flashcard-context-strip" aria-label="前後文原圖提示">
                  <span class="chip-label">行氣上下文：</span>
                  {current.prevSeq && (
                    <div class={`flashcard-ctx-thumb ${lightPaper ? 'light-paper' : ''}`} title="前一字">
                      <img src={glyphImageUrl(current.workId, current.prevSeq)} alt="前一字" />
                    </div>
                  )}
                  <span class="flashcard-ctx-arrow">→</span>
                  <div class="flashcard-ctx-current">本字</div>
                  {current.nextSeq && (
                    <>
                      <span class="flashcard-ctx-arrow">→</span>
                      <div class={`flashcard-ctx-thumb ${lightPaper ? 'light-paper' : ''}`} title="後一字">
                        <img src={glyphImageUrl(current.workId, current.nextSeq)} alt="後一字" />
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>
          )}

          {mode === 'quiz' ? (
            <div class="flashcard-choices" role="group" aria-label="選擇正確釋文">
              {choices.map((ch, idx) => {
                let cls = 'flashcard-choice';
                if (revealed) {
                  if (ch === current.char) cls += ' correct';
                  else if (ch === pickedChoice) cls += ' wrong';
                }
                return (
                  <button
                    key={ch}
                    type="button"
                    class={cls}
                    disabled={revealed}
                    onClick={() => chooseOption(ch)}
                  >
                    <small>{idx + 1}</small>
                    <span>{ch}</span>
                  </button>
                );
              })}
            </div>
          ) : !revealed ? (
            <div style={{ textAlign: 'center', margin: '14px 0 4px' }}>
              <button
                type="button"
                class="btn-primary btn-seal"
                style={{ minWidth: '180px' }}
                onClick={() => setRevealed(true)}
              >
                翻開看釋文（空白鍵）
              </button>
            </div>
          ) : (
            <div class="flashcard-selfgrade">
              <button
                type="button"
                class="btn-outline"
                onClick={() => markSelfGrade(false)}
              >
                ↻ 還不熟（加入練字清單）
              </button>
              <button
                type="button"
                class="btn-primary btn-seal"
                onClick={() => markSelfGrade(true)}
              >
                ✓ 認識，下一字
              </button>
            </div>
          )}

          {revealed && (
            <div class="flashcard-answer">
              <div class="flashcard-answer-head">
                <span class="flashcard-answer-char">{current.char}</span>
                <div>
                  <div style={{ fontWeight: 600 }}>
                    {currentAuthor ? `${currentAuthor.dynasty}・${currentAuthor.name}` : current.workId}
                    《{currentWork.aliases[0] ?? currentWork.title}》
                  </div>
                  <div style={{ fontSize: '12px', color: 'var(--ink-muted)' }}>
                    {SCRIPT_LABELS[current.script]}・第 {current.page} 頁・第 {current.seq} 字
                  </div>
                </div>
              </div>

              <div class="flashcard-answer-actions">
                <button
                  type="button"
                  class={`chip ${inFav ? 'active' : ''}`}
                  onClick={() =>
                    toggleInList('favorites', {
                      char: current.char,
                      work: current.workId,
                      seq: current.seq,
                      page: current.page,
                      script: current.script,
                    })
                  }
                >
                  {inFav ? '♥ 已收藏' : '♡ 收藏'}
                </button>
                <button
                  type="button"
                  class={`chip ${inPlan ? 'active' : ''}`}
                  onClick={() =>
                    toggleInList('practice', {
                      char: current.char,
                      work: current.workId,
                      seq: current.seq,
                      page: current.page,
                      script: current.script,
                    })
                  }
                >
                  {inPlan ? '✓ 練字清單' : '＋ 練字清單'}
                </button>
                <button
                  type="button"
                  class="chip"
                  onClick={() =>
                    navigate({
                      name: 'work',
                      workId: current.workId,
                      page: current.page,
                      seq: current.seq,
                    })
                  }
                >
                  原帖位置 ↗
                </button>
                <button
                  type="button"
                  class="chip"
                  onClick={() => navigate({ name: 'char', char: current.char })}
                >
                  查各家寫法
                </button>
                {mode === 'quiz' && (
                  <button
                    type="button"
                    class="btn-primary btn-seal"
                    style={{ height: '34px', padding: '0 16px', marginLeft: 'auto' }}
                    onClick={nextCard}
                  >
                    下一題 →
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {toast && <div class="toast">{toast}</div>}
    </div>
  );
}

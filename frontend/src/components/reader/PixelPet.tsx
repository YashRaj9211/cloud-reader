import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion, useAnimationControls, useReducedMotion } from "motion/react";

/*
 * A small pixel pet that sits on the reading tools pill: a frog, cat, rat or goat.
 * It walks to the tool in use and holds a highlighter or pencil while those are in hand,
 * reacts to new highlights (a yellow swipe) and pen strokes (a scribble), hops on page
 * turns, celebrates the last page, wanders along the pill when left alone and then sleeps.
 */

export type PetKind = "frog" | "cat" | "rat" | "goat";
export const PET_KINDS: { id: PetKind; label: string }[] = [
  { id: "frog", label: "Frog" },
  { id: "cat", label: "Cat" },
  { id: "rat", label: "Rat" },
  { id: "goat", label: "Goat" },
];

const PX = 3; // size of one pixel
const COLS = 14;
const ROWS = 11;
const W = COLS * PX;
const H = ROWS * PX;

type Frame = "idle" | "blink" | "sleep" | "happy" | "walk1" | "walk2" | "jump";
type Patch = Record<number, string>;

type PetDef = {
  colors: Record<string, string>;
  idle: string[];
  shut: Patch;
  happy: Patch;
  sleep?: Patch;
  walk1: Patch;
  walk2: Patch;
  jump: Patch;
};

const INK = { K: "#16150f", W: "#ffffff", P: "#ff8fa0", R: "#e2433b" };

/* Each row is 14 characters; "." is empty. Patches replace whole rows by index. */
const PETS: Record<PetKind, PetDef> = {
  frog: {
    colors: { ...INK, G: "#45C986", L: "#c9f2d9" },
    idle: [
      "..KKKK..KKKK..",
      ".KWWWWKKWWWWK.",
      ".KWKKWKKWKKWK.",
      "KGGGGGGGGGGGGK",
      "KGPGGGGGGGGPGK",
      "KGGGGKKKKGGGGK",
      ".KGGGGGGGGGGK.",
      ".KGGLLLLLLGGK.",
      "KGGKLLLLLLKGGK",
      "KGK.KLLLLK.KGK",
      "KKK..KKKK..KKK",
    ],
    shut: { 1: ".KGGGGKKGGGGK.", 2: ".KKKKKKKKKKKK." },
    happy: { 1: ".KGKKGKKGKKGK.", 2: ".KKGGKKKKGGKK.", 5: "KGGGGKRRKGGGGK" },
    sleep: { 5: "KGGGGGKKGGGGGK" },
    walk1: { 10: "KKK..KKKK...KK" },
    walk2: { 10: "KK...KKKK..KKK" },
    jump: { 9: ".KK.KLLLLK.KK.", 10: "KK...KKKK...KK" },
  },
  cat: {
    colors: { ...INK, G: "#FFA412", L: "#ffe2b8", D: "#c97400" },
    idle: [
      ".KK........KK.",
      ".KGK......KGK.",
      ".KGGKKKKKKGGK.",
      "KGGGGGGGGGGGGK",
      "KGWKGGGGGGWKGK",
      "KGGGGGPPGGGGGK",
      "KGLGGKGGKGGLGK",
      ".KGGGGGGGGGGK.",
      ".KGDGLLLLGDGK.",
      ".KGGKLLLLKGGK.",
      ".KKK.KKKK.KKK.",
    ],
    shut: { 4: "KGKKGGGGGGKKGK" },
    happy: { 4: "KGKGKGGGGKGKGK", 6: "KGLGGKRRKGGLGK" },
    sleep: { 6: "KGLGGGKKGGGLGK" },
    walk1: { 10: ".KKK..KKKK.KK." },
    walk2: { 10: ".KK.KKKK..KKK." },
    jump: { 9: ".KGK.KLLK.KGK.", 10: "KK...KKKK...KK" },
  },
  rat: {
    colors: { ...INK, G: "#A9ABAE", L: "#e6e1d8" },
    idle: [
      ".KKKK....KKKK.",
      "KPPPGK..KGPPPK",
      "KPPGGKKKKGGPPK",
      ".KKGGGGGGGGKK.",
      "..KGKGGGGKGK..",
      "..KGGGGGGGGK..",
      "...KGGPPGGK...",
      "...KLLKKLLK...",
      "..KGGLLLLGGK..",
      "..KGKLLLLKGKPP",
      "..KK.KKKK.KK.P",
    ],
    shut: { 4: "..KGKKGGKKGK.." },
    happy: { 4: "..KKGKGGKGKK..", 7: "...KLRRRRLK..." },
    sleep: { 7: "...KLLLLLLK..." },
    walk1: { 10: "..KK.KKKK..KKP" },
    walk2: { 10: "...KKKKKK.KK.P" },
    jump: { 10: ".KK..KKKK..KKP" },
  },
  goat: {
    colors: { ...INK, G: "#ece2d0", Y: "#b08a5a", D: "#c9b89c" },
    idle: [
      ".YY........YY.",
      "..YY......YY..",
      "KGGKGGGGGGKGGK",
      ".KKGGGGGGGGKK.",
      "..KGKWGGWKGK..",
      "..KGGGGGGGGK..",
      "...KGGGGGGK...",
      "...KGKGGKGK...",
      "....KGGGGK....",
      "....KKDDKK....",
      ".....KDDK.....",
    ],
    shut: { 4: "..KGKKGGKKGK.." },
    happy: { 4: "..KKGKGGKGKK..", 7: "...KGKRRKGK..." },
    walk1: { 10: "....KDDK......" },
    walk2: { 10: "......KDDK...." },
    jump: { 0: "YY..........YY", 1: ".YY........YY." },
  },
};

const build = (def: PetDef, ...patches: (Patch | undefined)[]) =>
  def.idle.map((row, i) => patches.reduce<string>((r, p) => (p && p[i] !== undefined ? p[i] : r), row));

const framesOf = (def: PetDef): Record<Frame, string[]> => ({
  idle: build(def),
  blink: build(def, def.shut),
  sleep: build(def, def.shut, def.sleep),
  happy: build(def, def.happy),
  walk1: build(def, def.walk1),
  walk2: build(def, def.walk2),
  jump: build(def, def.jump),
});

/* Merge runs of one colour on a row into a single rect: fewer nodes, no seams */
const rectsOf = (rows: string[], colors: Record<string, string>) => {
  const out: { x: number; y: number; w: number; c: string }[] = [];
  rows.forEach((row, y) => {
    let x = 0;
    while (x < row.length) {
      const ch = row[x];
      let end = x + 1;
      while (end < row.length && row[end] === ch) end++;
      if (ch !== ".") out.push({ x, y, w: end - x, c: colors[ch] ?? "#f0f" });
      x = end;
    }
  });
  return out;
};

export const PetSprite: React.FC<{ kind: PetKind; frame?: Frame; scale?: number }> = React.memo(
  ({ kind, frame = "idle", scale = PX }) => {
    const rects = useMemo(() => {
      const def = PETS[kind];
      return rectsOf(framesOf(def)[frame], def.colors);
    }, [kind, frame]);
    return (
      <svg width={COLS * scale} height={ROWS * scale} viewBox={`0 0 ${COLS} ${ROWS}`} shapeRendering="crispEdges" aria-hidden className="block">
        {rects.map((r, i) => (
          <rect key={i} x={r.x} y={r.y} width={r.w} height={1} fill={r.c} />
        ))}
      </svg>
    );
  },
);

/* ── Small pixel props ─────────────────────────────────────────────────────── */
const Pixels: React.FC<{ rows: string[]; colors: Record<string, string>; scale?: number }> = ({ rows, colors, scale = 2 }) => {
  const rects = useMemo(() => rectsOf(rows, colors), [rows, colors]);
  return (
    <svg width={rows[0].length * scale} height={rows.length * scale} viewBox={`0 0 ${rows[0].length} ${rows.length}`} shapeRendering="crispEdges" aria-hidden className="block">
      {rects.map((r, i) => (
        <rect key={i} x={r.x} y={r.y} width={r.w} height={1} fill={r.c} />
      ))}
    </svg>
  );
};

const HIGHLIGHTER = { rows: [".KK.", "KDDK", "KDDK", "KYYK", "KYYK", "KYYK", "KYYK", ".KK.", ".TT."], colors: { K: "#16150f", D: "#3a372f", Y: "#FFD21F", T: "#f5b800" } };
const PENCIL = { rows: [".K.", "KPK", "KMK", "KOK", "KOK", "KOK", "KOK", "KWK", ".B."], colors: { K: "#16150f", P: "#ff8fa0", M: "#b8b8b8", O: "#FFA412", W: "#f3d9b1", B: "#16150f" } };
const HEART = { rows: ["RR.RR", "RRRRR", ".RRR.", "..R.."], colors: { R: "#e2433b" } };
const ZED = { rows: ["ZZZ", ".Z.", "ZZZ"], colors: { Z: "currentColor" } };

const SPARKS = ["#FFD21F", "#2B74E0", "#FFA412", "#C9B5EA", "#45C986", "#E2433B"];
const WANDER_AFTER = 20_000;
const SLEEP_AFTER = 60_000;

type Reaction = "highlight" | "write" | "heart" | null;
export type PetMarks = { highlights: number; ink: number; notes: number; other: number };

export const PixelPet: React.FC<{
  kind: PetKind;
  /** Box the pet is positioned in (the pill wrapper) */
  containerRef: React.RefObject<HTMLElement | null>;
  /** Scrolling pill, to follow its buttons when it scrolls */
  scrollerRef: React.RefObject<HTMLElement | null>;
  /** id of the button the pet walks to */
  targetId: string;
  /** Tool in hand: the pet holds a highlighter or a pencil for these */
  tool: string;
  page: number;
  totalPages: number;
  marks: PetMarks;
}> = ({ kind, containerRef, scrollerRef, targetId, tool, page, totalPages, marks }) => {
  const reduce = useReducedMotion();
  const hop = useAnimationControls();

  const [toolX, setToolX] = useState<number | null>(null);
  const [wanderX, setWanderX] = useState<number | null>(null);
  const [x, setX] = useState<number | null>(null);
  const [walk, setWalk] = useState<{ duration: number } | null>(null);
  const [step, setStep] = useState(false);
  const [facing, setFacing] = useState<1 | -1>(1);
  const [blinking, setBlinking] = useState(false);
  const [phase, setPhase] = useState<"awake" | "wander" | "sleep">("awake");
  const [jumping, setJumping] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [reaction, setReaction] = useState<Reaction>(null);
  const [reactionKey, setReactionKey] = useState(0);
  const [hearts, setHearts] = useState<number[]>([]);
  const [sparks, setSparks] = useState(0);

  const shownX = useRef<number | null>(null);
  const instant = useRef(true);
  const timers = useRef<number[]>([]);
  const idleTimers = useRef<number[]>([]);
  const reactionTimer = useRef<number | undefined>(undefined);

  const later = (fn: () => void, ms: number) => {
    timers.current.push(window.setTimeout(fn, ms));
  };
  useEffect(
    () => () => {
      timers.current.forEach(clearTimeout);
      idleTimers.current.forEach(clearTimeout);
      window.clearTimeout(reactionTimer.current);
    },
    [],
  );

  /* ── Something happened: back to the tool, and restart the idle clock ── */
  const poke = useCallback(() => {
    setPhase("awake");
    setWanderX(null);
    idleTimers.current.forEach(clearTimeout);
    idleTimers.current = [
      window.setTimeout(() => setPhase("wander"), WANDER_AFTER),
      window.setTimeout(() => setPhase("sleep"), SLEEP_AFTER),
    ];
  }, []);
  useEffect(() => {
    poke();
  }, [poke]);

  const doHop = useCallback(
    (height = 9) => {
      if (reduce) return;
      setJumping(true);
      hop
        .start({ y: [0, -height, 0], transition: { duration: 0.36, times: [0, 0.45, 1], ease: ["easeOut", "easeIn"] } })
        .then(() => setJumping(false));
    },
    [hop, reduce],
  );

  const react = useCallback((r: Exclude<Reaction, null>, ms: number) => {
    setReaction(r);
    setReactionKey((k) => k + 1);
    window.clearTimeout(reactionTimer.current);
    reactionTimer.current = window.setTimeout(() => setReaction(null), ms);
  }, []);

  const heart = useCallback(() => {
    const id = Date.now() + Math.random();
    setHearts((h) => [...h, id]);
    later(() => setHearts((h) => h.filter((v) => v !== id)), 900);
  }, []);

  /* ── Where the tool button is ── */
  const measure = useCallback(() => {
    const box = containerRef.current;
    const el = document.getElementById(targetId);
    if (!box || !el) return;
    // Layout units (offsetLeft), not screen pixels: stays right under browser or CSS zoom.
    // The buttons sit in the scrolling pill, so its scroll is taken off.
    let left = 0;
    for (let n: HTMLElement | null = el; n && n !== box; n = n.offsetParent as HTMLElement | null) left += n.offsetLeft;
    left -= scrollerRef.current?.scrollLeft ?? 0;
    setToolX(Math.round(Math.min(Math.max(left + el.offsetWidth / 2 - W / 2, 6), box.offsetWidth - W - 6)));
  }, [containerRef, scrollerRef, targetId]);

  useLayoutEffect(() => {
    measure();
  }, [measure, tool]);
  useEffect(() => {
    poke();
  }, [targetId, poke]);
  useEffect(() => {
    const scroller = scrollerRef.current;
    const onChange = () => {
      // Follow a scroll or resize at once: that is not a walk
      instant.current = true;
      setWanderX(null);
      measure();
    };
    window.addEventListener("resize", onChange);
    scroller?.addEventListener("scroll", onChange, { passive: true });
    return () => {
      window.removeEventListener("resize", onChange);
      scroller?.removeEventListener("scroll", onChange);
    };
  }, [measure, scrollerRef]);

  /* ── Walk to wherever it should be: the tool, or a spot it wanders to ── */
  const targetX = wanderX ?? toolX;
  useEffect(() => {
    if (targetX === null) return;
    const prev = shownX.current;
    shownX.current = targetX;
    if (prev === null || instant.current || reduce) {
      instant.current = false;
      setWalk(null);
    } else if (Math.abs(targetX - prev) > 2) {
      setFacing(targetX > prev ? 1 : -1);
      const speed = wanderX !== null ? 55 : 150; // px per second: strolling vs going to work
      setWalk({ duration: Math.min(wanderX !== null ? 4 : 1.1, Math.max(0.22, Math.abs(targetX - prev) / speed)) });
    }
    setX(targetX);
  }, [targetX]); // eslint-disable-line react-hooks/exhaustive-deps

  // Legs while walking
  useEffect(() => {
    if (!walk) return;
    const t = window.setInterval(() => setStep((s) => !s), wanderX !== null ? 180 : 120);
    return () => window.clearInterval(t);
  }, [walk, wanderX]);

  /* ── Left alone: stroll along the pill now and then ── */
  useEffect(() => {
    if (phase !== "wander" || reduce) return;
    const pick = () => {
      const box = containerRef.current;
      if (!box) return;
      const max = box.offsetWidth - W - 6;
      const from = shownX.current ?? 6;
      // Go somewhere at least a quarter of the pill away, so it is a real stroll
      let next = from;
      for (let i = 0; i < 6 && Math.abs(next - from) < max / 4; i++) next = 6 + Math.random() * (max - 6);
      setWanderX(Math.round(next));
    };
    pick();
    const t = window.setInterval(pick, 5200);
    return () => window.clearInterval(t);
  }, [phase, reduce, containerRef]);

  /* ── Blink now and then ── */
  useEffect(() => {
    if (phase === "sleep") return;
    let t: number;
    const next = () => {
      t = window.setTimeout(() => {
        setBlinking(true);
        window.setTimeout(() => setBlinking(false), 140);
        next();
      }, 2600 + Math.random() * 3200);
    };
    next();
    return () => window.clearTimeout(t);
  }, [phase]);

  /* ── Page turns: hop; the last page: celebrate ── */
  const firstPage = useRef(true);
  useEffect(() => {
    if (firstPage.current) {
      firstPage.current = false;
      return;
    }
    poke();
    if (totalPages > 1 && page === totalPages) {
      react("heart", 1200);
      heart();
      setSparks((n) => n + 1);
      doHop(14);
      later(() => doHop(9), 420);
    } else {
      doHop();
    }
  }, [page]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ── New marks: each kind has its own reaction ── */
  const lastMarks = useRef(marks);
  useEffect(() => {
    const prev = lastMarks.current;
    lastMarks.current = marks;
    if (marks.highlights > prev.highlights) {
      poke();
      react("highlight", 1100);
      doHop(5);
    } else if (marks.ink > prev.ink) {
      poke();
      react("write", 1300);
    } else if (marks.notes > prev.notes || marks.other > prev.other) {
      poke();
      react("heart", 900);
      heart();
      doHop(6);
    }
  }, [marks.highlights, marks.ink, marks.notes, marks.other]); // eslint-disable-line react-hooks/exhaustive-deps

  const asleep = phase === "sleep";
  const frame: Frame = jumping
    ? "jump"
    : reaction === "highlight" || reaction === "heart" || hovered
      ? "happy"
      : walk
        ? step
          ? "walk1"
          : "walk2"
        : asleep
          ? "sleep"
          : blinking || reaction === "write"
            ? "blink"
            : "idle";

  const holding = asleep ? null : tool === "highlight" ? HIGHLIGHTER : tool === "ink" ? PENCIL : null;

  if (x === null) return null;

  return (
    <motion.div
      className="absolute left-0 bottom-[calc(100%-4px)] z-10"
      initial={false}
      animate={{ x }}
      transition={walk ? { duration: walk.duration, ease: "linear" } : { duration: 0 }}
      onAnimationComplete={() => setWalk(null)}
      style={{ width: W, height: H }}
    >
      {/* hop and facing */}
      <motion.div animate={hop} style={{ scaleX: facing }} className="relative w-full h-full">
        {/* hover wiggle */}
        <motion.div
          className="relative w-full h-full"
          animate={hovered && !reduce ? { rotate: [0, -9, 8, -4, 0] } : { rotate: 0 }}
          transition={{ duration: 0.5, ease: "easeInOut" }}
          style={{ originY: 1 }}
        >
          <button
            type="button"
            onPointerEnter={() => {
              setHovered(true);
              poke();
            }}
            onPointerLeave={() => setHovered(false)}
            onClick={() => {
              poke();
              react("heart", 900);
              heart();
              doHop(10);
            }}
            aria-label="Reading buddy"
            title="Pet me"
            className="block cursor-pointer outline-none focus-visible:ring-2 ring-[var(--text)] rounded-sm"
          >
            <PetSprite kind={kind} frame={frame} />
          </button>

          {/* highlighter or pencil in hand */}
          <AnimatePresence>
            {holding && (
              <motion.span
                key={holding === HIGHLIGHTER ? "hl" : "pen"}
                className="pointer-events-none absolute"
                style={{ left: W - 7, top: H * 0.28, originX: 0.5, originY: 1 }}
                initial={{ opacity: 0, rotate: 0, y: 4 }}
                animate={
                  reaction === "write" && !reduce
                    ? { opacity: 1, y: 0, rotate: [20, 38, 14, 40, 18, 36, 20] }
                    : { opacity: 1, y: 0, rotate: 24 }
                }
                exit={{ opacity: 0, y: 4 }}
                transition={reaction === "write" ? { duration: 1.1, ease: "easeInOut" } : { duration: 0.2 }}
              >
                <Pixels rows={holding.rows} colors={holding.colors} />
              </motion.span>
            )}
          </AnimatePresence>
        </motion.div>

        {/* a new highlight: a yellow swipe under its feet */}
        <AnimatePresence>
          {reaction === "highlight" && (
            <motion.span
              key={`hl-${reactionKey}`}
              className="pointer-events-none absolute -bottom-0.5 left-0 h-[5px] bg-[#FFD21F]/80 mix-blend-multiply"
              style={{ originX: 0 }}
              initial={{ width: 0, opacity: 1 }}
              animate={{ width: W + 10, opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: reduce ? 0 : 0.45, ease: "easeOut" }}
            />
          )}
        </AnimatePresence>

        {/* a pen stroke: scribble dots appear one after another */}
        <AnimatePresence>
          {reaction === "write" && (
            <motion.span key={`wr-${reactionKey}`} className="pointer-events-none absolute -bottom-0.5 flex gap-[3px]" style={{ left: W - 2 }} exit={{ opacity: 0 }}>
              {[0, 1, 2].map((i) => (
                <motion.span
                  key={i}
                  className="block w-[3px] h-[3px] bg-[#16150f] dark:bg-white"
                  initial={{ opacity: 0, y: 0 }}
                  animate={{ opacity: 1, y: i % 2 ? -2 : 0 }}
                  transition={{ delay: reduce ? 0 : 0.2 + i * 0.25, duration: 0.1 }}
                />
              ))}
            </motion.span>
          )}
        </AnimatePresence>
      </motion.div>

      {/* hearts */}
      <AnimatePresence>
        {hearts.map((id) => (
          <motion.span
            key={id}
            className="pointer-events-none absolute left-1/2 -top-1 -ml-[7px]"
            initial={{ opacity: 0, y: 0, scale: 0.6 }}
            animate={{ opacity: [0, 1, 1, 0], y: reduce ? 0 : -18, scale: 1 }}
            transition={{ duration: 0.9, ease: "easeOut" }}
          >
            <Pixels rows={HEART.rows} colors={HEART.colors} scale={3} />
          </motion.span>
        ))}
      </AnimatePresence>

      {/* asleep */}
      <AnimatePresence>
        {asleep && !walk && (
          <motion.span
            className="pointer-events-none absolute -right-2 -top-3 text-[var(--text-muted)]"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
          >
            <motion.span
              className="block"
              animate={reduce ? undefined : { y: [0, -4, 0], opacity: [0.4, 1, 0.4] }}
              transition={{ duration: 2.4, repeat: Infinity, ease: "easeInOut" }}
            >
              <Pixels rows={ZED.rows} colors={ZED.colors} scale={2} />
            </motion.span>
          </motion.span>
        )}
      </AnimatePresence>

      {/* last page */}
      <AnimatePresence>
        {sparks > 0 && (
          <motion.span key={sparks} className="pointer-events-none absolute inset-0" exit={{ opacity: 0 }}>
            {SPARKS.map((c, i) => {
              const a = (i / SPARKS.length) * Math.PI * 2 - Math.PI / 2;
              return (
                <motion.span
                  key={i}
                  className="absolute left-1/2 top-1/2 w-[4px] h-[4px]"
                  style={{ background: c }}
                  initial={{ x: 0, y: 0, opacity: 1 }}
                  animate={{ x: Math.cos(a) * 28, y: Math.sin(a) * 24 - 8, opacity: 0 }}
                  transition={{ duration: reduce ? 0.01 : 0.8, ease: "easeOut" }}
                  onAnimationComplete={() => i === 0 && setSparks(0)}
                />
              );
            })}
          </motion.span>
        )}
      </AnimatePresence>
    </motion.div>
  );
};

export default PixelPet;

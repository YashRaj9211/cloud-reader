import React, { useEffect, useRef, useState } from "react";
import { ArrowLeft, Check, Plus, Upload } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useShallow } from "zustand/react/shallow";
import { useAppStore } from "../../store";
import { spring } from "../../lib/motion";
import AssetSlot from "./AssetSlot";
import { FolderArt, folderStyle } from "./FolderCard";
import { PALETTE, primaryBtn, quietBtn } from "./shared";

const ONBOARDED_KEY = "cloudreader_onboarded";
export const isOnboarded = () => {
  try {
    return localStorage.getItem(ONBOARDED_KEY) === "true";
  } catch {
    return true; // without storage the intro would come back on every visit
  }
};
const markOnboarded = () => {
  try {
    localStorage.setItem(ONBOARDED_KEY, "true");
  } catch {
    /* storage unavailable */
  }
};

/* ── Step 1: folders ──────────────────────────────────────────────────────── */
const IDEAS = ["Study", "Work", "To read", "Research", "Manuals", "Recipes"];

const FolderStep: React.FC<{ picked: string[]; setPicked: (names: string[]) => void; existing: string[] }> = ({
  picked,
  setPicked,
  existing,
}) => {
  const [own, setOwn] = useState("");
  const taken = (name: string) => [...picked, ...existing].some((n) => n.toLowerCase() === name.toLowerCase());
  const ideas = [...IDEAS.filter((n) => !existing.includes(n)), ...picked.filter((n) => !IDEAS.includes(n))];
  const addOwn = (e: React.FormEvent) => {
    e.preventDefault();
    const name = own.trim();
    if (name && !taken(name)) setPicked([...picked, name]);
    setOwn("");
  };
  return (
    <>
      <div className="flex flex-wrap gap-2">
        {ideas.map((name) => {
          const on = picked.includes(name);
          return (
            <button
              key={name}
              aria-pressed={on}
              onClick={() => setPicked(on ? picked.filter((n) => n !== name) : [...picked, name])}
              className={`h-11 inline-flex items-center gap-2 rounded-full px-4 text-[15px] cursor-pointer transition-colors ${
                on
                  ? "bg-[#16150f] dark:bg-white text-white dark:text-black"
                  : "bg-white/80 dark:bg-white/[.08] text-[var(--text)] hover:bg-white dark:hover:bg-white/15"
              }`}
            >
              {on ? <Check size={16} /> : <Plus size={16} className="opacity-50" />} {name}
            </button>
          );
        })}
      </div>
      <form onSubmit={addOwn} className="mt-3 flex gap-2 max-w-sm">
        <input
          value={own}
          onChange={(e) => setOwn(e.target.value)}
          aria-label="Your own folder name"
          placeholder="Or type your own"
          maxLength={60}
          className="flex-1 min-w-0 h-11 rounded-full bg-white/80 dark:bg-white/[.08] px-4 text-[15px] text-[var(--text)] placeholder:text-[var(--text-muted)] outline-none focus:ring-2 ring-[var(--text)]"
        />
        <button type="submit" disabled={!own.trim()} className={`${quietBtn} h-11 px-5`}>
          Add
        </button>
      </form>
    </>
  );
};

const FolderPreview: React.FC<{ picked: string[] }> = ({ picked }) =>
  picked.length === 0 ? (
    <AssetSlot file="onboard-folders.webp" className="w-full max-w-[420px] aspect-square mx-auto" />
  ) : (
    <div className="grid grid-cols-2 gap-x-5 gap-y-7 sm:gap-x-8" aria-hidden>
      <AnimatePresence initial={false}>
        {picked.slice(0, 6).map((name, i) => (
          <motion.div
            key={name}
            layout
            initial={{ opacity: 0, y: 18, scale: 0.92 }}
            animate={{ opacity: 1, y: 0, scale: 1, transition: spring.soft }}
            exit={{ opacity: 0, scale: 0.9, transition: { duration: 0.12 } }}
          >
            <div className="folder group relative w-full aspect-[1.18]" style={folderStyle(PALETTE[i % PALETTE.length])}>
              <FolderArt shelf={{ id: name, name, books: [], color: PALETTE[i % PALETTE.length] }} caption="Empty" />
            </div>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );

/* ── Step 2: try the highlighter on a sample page ─────────────────────────── */
const SAMPLE =
  "Sea otters sometimes hold hands while they sleep, so they do not drift apart. They also wrap themselves in kelp, which is rooted to the sea floor and keeps them in one place.".split(" ");
const FIRST_SENTENCE = SAMPLE.findIndex((w) => w.endsWith("."));
const INKS = [
  { name: "Yellow", color: "#fbbf24" },
  { name: "Green", color: "#10b981" },
  { name: "Blue", color: "#3b82f6" },
  { name: "Pink", color: "#ec4899" },
];

const SamplePage: React.FC<{ marks: Record<number, string>; setMarks: (m: Record<number, string>) => void; ink: string }> = ({
  marks,
  setMarks,
  ink,
}) => {
  const [drag, setDrag] = useState<{ from: number; to: number } | null>(null);
  const wordAt = (x: number, y: number) => {
    const el = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-word]");
    return el ? Number(el.dataset.word) : null;
  };
  const inDrag = (i: number) => drag && i >= Math.min(drag.from, drag.to) && i <= Math.max(drag.from, drag.to);
  const finish = () => {
    if (!drag) return;
    const next = { ...marks };
    SAMPLE.forEach((_, i) => {
      if (inDrag(i)) next[i] = ink;
    });
    setMarks(next);
    setDrag(null);
  };
  return (
    <div className="relative">
      <div className="bg-[#fffdf8] text-[#1b1a17] rounded-[6px] shadow-[0_1px_2px_rgba(0,0,0,.12),0_24px_48px_-24px_rgba(0,0,0,.4)] px-7 pt-9 pb-14 sm:px-11 sm:pt-12 sm:pb-20">
        <p className="font-reading font-semibold text-[22px] sm:text-[26px] leading-tight">Sleeping at sea</p>
        <p
          className="mt-4 font-reading text-[18px] sm:text-[20px] leading-[1.75] select-none touch-none cursor-text"
          onPointerDown={(e) => {
            const word = wordAt(e.clientX, e.clientY);
            if (word === null) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            setDrag({ from: word, to: word });
          }}
          onPointerMove={(e) => {
            const word = drag && wordAt(e.clientX, e.clientY);
            if (drag && word !== null && word !== drag.to) setDrag({ from: drag.from, to: word });
          }}
          onPointerUp={finish}
          onPointerCancel={() => setDrag(null)}
        >
          {SAMPLE.map((word, i) => {
            const color = inDrag(i) ? ink : marks[i];
            return (
              <span key={i} data-word={i} className="py-[3px]" style={color ? { backgroundColor: `${color}66` } : undefined}>
                {word}{" "}
              </span>
            );
          })}
        </p>
      </div>
      <AssetSlot
        file="onboard-highlight.webp"
        className="pointer-events-none absolute z-10 -bottom-[16%] right-0 sm:-right-[6%] w-[30%] aspect-square"
        imgClassName="drop-shadow-[0_14px_16px_rgba(0,0,0,.22)]"
      />
    </div>
  );
};

/* ── The intro ────────────────────────────────────────────────────────────── */
export const Onboarding: React.FC<{ onDone: () => void; onUpload: (file: File) => void }> = ({ onDone, onUpload }) => {
  const { folders, createFolder, uploadingName } = useAppStore(
    useShallow((s) => ({
      folders: s.folders,
      createFolder: s.createFolder,
      uploadingName: s.uploadingName,
    })),
  );
  const [step, setStep] = useState(0);
  const [picked, setPicked] = useState<string[]>([]);
  const [creating, setCreating] = useState(false);
  const [marks, setMarks] = useState<Record<number, string>>({});
  const [ink, setInk] = useState(INKS[0].color);
  const [over, setOver] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);

  // Screen readers and keyboards start at the new step, not at the old button
  const shown = useRef(false);
  useEffect(() => {
    if (shown.current) headingRef.current?.focus();
    shown.current = true;
  }, [step]);

  const finish = () => {
    markOnboarded();
    onDone();
  };
  const upload = (file?: File) => {
    if (!file) return;
    markOnboarded();
    onUpload(file);
  };
  const makeFolders = async () => {
    setCreating(true);
    // One after the other: the newest is listed first, so the first choice goes last
    for (const name of [...picked].reverse()) await createFolder(name);
    setPicked([]);
    setCreating(false);
    setStep(1);
  };
  const hasMarks = Object.keys(marks).length > 0;

  const steps = [
    {
      title: "Start with a few folders",
      text: "They are made in your Google Drive. You can rename them or add more later.",
      body: <FolderStep picked={picked} setPicked={setPicked} existing={folders.map((f) => f.name)} />,
      visual: <FolderPreview picked={picked} />,
      next: (
        <button onClick={picked.length ? makeFolders : () => setStep(1)} disabled={creating} className={primaryBtn}>
          {creating ? "Making folders…" : picked.length ? `Make ${picked.length} folder${picked.length === 1 ? "" : "s"}` : "Continue without folders"}
        </button>
      ),
    },
    {
      title: "Try the highlighter",
      text: "Drag across a sentence on the page. In your own PDFs, highlights and notes are saved as you go.",
      body: (
        <>
          <div className="flex items-center gap-1.5" role="radiogroup" aria-label="Highlighter colour">
            {INKS.map((c) => (
              <button
                key={c.name}
                role="radio"
                aria-checked={ink === c.color}
                aria-label={c.name}
                onClick={() => setInk(c.color)}
                className="w-11 h-11 rounded-full grid place-items-center cursor-pointer"
              >
                <span
                  className={`w-7 h-7 rounded-full transition-shadow ${ink === c.color ? "ring-2 ring-offset-2 ring-[var(--text)] ring-offset-[#f7f4ee] dark:ring-offset-[#141412]" : ""}`}
                  style={{ backgroundColor: c.color }}
                />
              </button>
            ))}
          </div>
          <p className="mt-3 min-h-11 flex items-center text-[15px] text-[var(--text-muted)]" aria-live="polite">
            {hasMarks ? (
              <span>
                Done. Want to start over?{" "}
                <button onClick={() => setMarks({})} className="underline underline-offset-4 text-[var(--text)] cursor-pointer">
                  Clear the page
                </button>
              </span>
            ) : (
              <button
                onClick={() => setMarks(Object.fromEntries(SAMPLE.slice(0, FIRST_SENTENCE + 1).map((_, i) => [i, ink])))}
                className="underline underline-offset-4 text-[var(--text)] cursor-pointer"
              >
                Highlight the first sentence for me
              </button>
            )}
          </p>
        </>
      ),
      visual: <SamplePage marks={marks} setMarks={setMarks} ink={ink} />,
      next: (
        <button onClick={() => setStep(2)} className={primaryBtn}>
          Continue
        </button>
      ),
    },
    {
      title: "Add your first PDF",
      text: "It opens as soon as it is uploaded. To ask questions about it, choose Index for AI in the reader's More menu, then press Ask.",
      body: null,
      visual: (
        <button
          onClick={() => fileRef.current?.click()}
          disabled={!!uploadingName}
          onDragOver={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setOver(true);
          }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setOver(false);
            upload(e.dataTransfer.files[0]);
          }}
          className={`w-full min-h-[300px] sm:min-h-[380px] rounded-[32px] border-2 border-dashed px-6 py-8 flex flex-col items-center justify-center text-center cursor-pointer transition-colors outline-none focus-visible:ring-2 ring-[var(--text)] ${
            over
              ? "border-[#16150f] dark:border-white bg-[#FFD21F]/30"
              : "border-black/20 dark:border-white/25 bg-white/50 dark:bg-white/[.04] hover:bg-white/80 dark:hover:bg-white/[.07]"
          }`}
        >
          <AssetSlot file="onboard-upload.webp" className="w-48 h-48 sm:w-60 sm:h-60 mb-4" />
          <span className="block text-[18px] font-medium text-[var(--text)] max-w-full truncate">
            {uploadingName ? (
              `Uploading ${uploadingName}`
            ) : (
              <>
                <span className="[@media(pointer:coarse)]:hidden">Drop a PDF here</span>
                <span className="[@media(pointer:fine)]:hidden">Tap to choose a PDF</span>
              </>
            )}
          </span>
          <span className={`mt-1 block text-[15px] text-[var(--text-muted)] ${uploadingName ? "" : "[@media(pointer:coarse)]:hidden"}`}>
            {uploadingName ? "This can take a moment for a large file" : "or click to choose one"}
          </span>
        </button>
      ),
      next: (
        <button onClick={() => fileRef.current?.click()} disabled={!!uploadingName} className={primaryBtn}>
          <Upload size={17} /> {uploadingName ? "Uploading…" : "Choose a PDF"}
        </button>
      ),
    },
  ];
  const current = steps[step];

  return (
    <div className="min-h-[calc(100dvh-5rem-var(--safe-top))] flex flex-col">
      <input
        ref={fileRef}
        type="file"
        accept="application/pdf,.pdf"
        className="hidden"
        onChange={(e) => {
          upload(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
      <div className="flex items-center justify-between h-11">
        <span className="font-display font-bold text-[20px] tracking-[-0.03em] text-[var(--text)]">CloudReader</span>
        <button
          onClick={finish}
          disabled={!!uploadingName}
          className="h-11 px-4 -mr-4 rounded-full text-[15px] text-[var(--text-muted)] hover:text-[var(--text)] cursor-pointer disabled:opacity-40"
        >
          {step === 2 ? "Go to my library" : "Skip"}
        </button>
      </div>

      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={step}
          initial={{ opacity: 0, x: 24 }}
          animate={{ opacity: 1, x: 0, transition: spring.soft }}
          exit={{ opacity: 0, x: -16, transition: { duration: 0.12 } }}
          className="flex-1 grid lg:grid-cols-[1fr_1.05fr] lg:items-center content-start gap-8 lg:gap-16 py-8"
        >
          <div>
            <h1
              ref={headingRef}
              tabIndex={-1}
              className="font-display font-bold text-[44px] sm:text-[64px] leading-[.95] tracking-[-0.045em] text-[#16150f] dark:text-white text-balance outline-none"
            >
              {current.title}
            </h1>
            <p className="mt-4 max-w-[44ch] text-[17px] leading-relaxed text-[var(--text-muted)]">{current.text}</p>
            {current.body && <div className="mt-6">{current.body}</div>}
          </div>
          <div className="w-full max-w-[520px] mx-auto lg:mx-0 lg:justify-self-end">{current.visual}</div>
        </motion.div>
      </AnimatePresence>

      <div className="sticky z-30 bottom-0 -mx-5 sm:mx-0 px-5 sm:px-0 pt-4 pb-[calc(1rem+var(--safe-bottom))] flex items-center gap-3 bg-[var(--paper)] sm:bg-transparent">
        {step > 0 && (
          <button onClick={() => setStep(step - 1)} disabled={!!uploadingName} aria-label="Back" className={`${quietBtn} w-12 !px-0 shrink-0`}>
            <ArrowLeft size={18} />
          </button>
        )}
        {current.next}
        <span className="ml-auto text-[14px] tabular-nums text-[var(--text-muted)]">
          Step {step + 1} of {steps.length}
        </span>
      </div>
    </div>
  );
};

export default Onboarding;

/** Shown while the session is checked: a folder with a page rising out of it */
export default function LoadingScreen() {
  return (
    <div className="library-paper min-h-dvh w-full flex flex-col items-center justify-center gap-7 text-[var(--text)]" role="status">
      <div
        className="relative w-[104px] h-[88px]"
        style={{ '--folder': '#FFD21F', '--folder-ink': '#1b1a17' } as React.CSSProperties}
        aria-hidden
      >
        <span className="folder-back absolute inset-x-0 bottom-0 top-[14%] rounded-[14px]" />
        <span className="folder-back absolute left-0 top-[6%] h-[14%] w-[42%] rounded-t-[10px]" />
        <span className="loading-page absolute left-[24%] top-[4%] w-[52%] h-[70%] rounded-[5px] bg-white shadow-[0_2px_8px_rgba(0,0,0,.18)] p-[9%]">
          <span className="block h-[3px] rounded bg-black/20" />
          <span className="block h-[3px] rounded bg-black/20 mt-[14%] w-4/5" />
          <span className="block h-[3px] rounded bg-black/20 mt-[14%] w-3/5" />
        </span>
        <span className="absolute inset-x-0 bottom-0 h-[56%] rounded-[14px] bg-[var(--folder)] shadow-[inset_0_1px_0_rgba(255,255,255,.4),0_14px_24px_-14px_rgba(0,0,0,.45)]" />
      </div>
      <p className="text-[16px] text-[var(--text-muted)]">Opening your library</p>
    </div>
  );
}

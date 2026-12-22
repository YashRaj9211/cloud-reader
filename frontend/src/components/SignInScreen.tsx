import React from 'react';
import { motion } from 'motion/react';
import { ShieldAlert, Sun, Moon } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { useAppStore } from '../store';
import { fadeUp, spring, stagger } from '../lib/motion';
import { canUseDriveDirectly } from '../lib/googleAccess';
import AssetSlot from './library/AssetSlot';
import { FolderArt, folderStyle } from './library/FolderCard';
import { PALETTE, demoBook, primaryBtn } from './library/shared';

const GoogleMark = () => (
  <span className="w-7 h-7 -ml-2.5 rounded-full bg-white grid place-items-center">
    <svg viewBox="0 0 48 48" className="w-4 h-4" aria-hidden>
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  </span>
);

const FOLDERS = [
  { name: 'Study', color: PALETTE[1], books: [demoBook('d1', 'Lecture notes'), demoBook('d2', 'Past papers')] },
  { name: 'Work', color: PALETTE[0], books: [demoBook('d4', 'Contract draft'), demoBook('d5', 'Q3 report'), demoBook('d6', 'Style guide')] },
  { name: 'To read', color: PALETTE[4], books: [demoBook('d8', 'Short stories')] },
];

/** The library as a picture: three folders with the cat lying on top of them */
const Artwork = () => (
  <div className="relative w-full max-w-[620px] mx-auto pt-[41%]" aria-hidden>
    <div className="grid grid-cols-3 gap-[4%]">
      {FOLDERS.map((f, i) => (
        <motion.div
          key={f.name}
          initial={{ opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0, transition: { ...spring.soft, delay: 0.1 + i * 0.07 } }}
        >
          <div className="folder group relative w-full aspect-[1.05]" style={folderStyle(f.color)}>
            <FolderArt shelf={{ id: f.name, ...f }} caption="" />
          </div>
        </motion.div>
      ))}
    </div>
    <motion.div
      initial={{ opacity: 0, y: -18, rotate: -2 }}
      animate={{ opacity: 1, y: 0, rotate: 0, transition: { ...spring.soft, delay: 0.4 } }}
      // The square image has empty margins above and below the cat
      className="absolute z-20 left-[10%] top-[-13%] w-[80%] aspect-square pointer-events-none [clip-path:inset(0_-10%_12%_-10%)]"
    >
      <AssetSlot
        file="cat.webp"
        className="w-full h-full"
        imgClassName="drop-shadow-[0_18px_20px_rgba(0,0,0,.22)]"
      />
    </motion.div>
  </div>
);

export const SignInScreen: React.FC = () => {
  const { connection, isConnecting, darkMode, toggleDarkMode, authError, login } = useAppStore(
    useShallow((s) => ({ connection: s.connection, isConnecting: s.isConnecting, darkMode: s.darkMode, toggleDarkMode: s.toggleDarkMode, authError: s.authError, login: s.login })),
  );

  return (
    <div className="library-paper min-h-dvh w-full overflow-hidden flex flex-col text-[var(--text)]">
      <header className="mx-auto w-full max-w-6xl px-5 sm:px-8 pt-[calc(1.25rem+var(--safe-top))] sm:pt-8 flex items-center justify-between">
        <span className="font-display font-bold text-[20px] tracking-[-0.03em]">CloudReader</span>
        <button
          onClick={toggleDarkMode}
          aria-label={darkMode ? 'Light mode' : 'Dark mode'}
          title={darkMode ? 'Light mode' : 'Dark mode'}
          className="w-11 h-11 rounded-full grid place-items-center bg-[#e9e3d8] dark:bg-white/10 cursor-pointer transition-transform hover:scale-105 active:scale-95"
        >
          {darkMode ? <Sun size={19} strokeWidth={1.75} /> : <Moon size={19} strokeWidth={1.75} />}
        </button>
      </header>

      <main className="flex-1 mx-auto w-full max-w-6xl px-5 sm:px-8 py-8 sm:py-12 grid lg:grid-cols-[1.02fr_1fr] items-center gap-10 lg:gap-14">
        <motion.div variants={stagger(0.06)} initial="hidden" animate="show">
          <motion.h1
            variants={fadeUp}
            className="font-display font-bold text-[46px] sm:text-[68px] lg:text-[76px] leading-[.95] tracking-[-0.045em] text-[#16150f] dark:text-white text-balance"
          >
            Read, mark up and question your PDFs
          </motion.h1>
          <motion.p variants={fadeUp} className="mt-5 max-w-[42ch] text-[17px] sm:text-[18px] leading-relaxed text-[var(--text-muted)]">
            Your documents and notes stay in your own Google Drive, so you can carry on reading on any device.
          </motion.p>

          {authError && (
            <motion.p
              variants={fadeUp}
              role="alert"
              className="mt-6 max-w-md flex items-start gap-2.5 rounded-2xl bg-[#E2433B]/10 px-4 py-3 text-[15px] text-[#a52a22] dark:text-[#ff9b94]"
            >
              <ShieldAlert size={18} className="shrink-0 mt-0.5" /> {authError}
            </motion.p>
          )}

          <motion.div variants={fadeUp} className="mt-8">
            <button onClick={login} disabled={isConnecting} className={`${primaryBtn} h-14 px-7 text-[16px] max-sm:w-full`}>
              <GoogleMark /> {isConnecting ? 'Connecting…' : 'Continue with Google'}
            </button>
            <p className="mt-4 max-w-[44ch] text-[14px] leading-relaxed text-[var(--text-muted)]">
              CloudReader only gets access to files you add with it, not to the rest of your Drive.
              {connection !== 'server' && canUseDriveDirectly && ' The server is off at the moment: you can read and take notes, and the AI features come back later.'}
            </p>
          </motion.div>
        </motion.div>

        <Artwork />
      </main>
    </div>
  );
};

export default SignInScreen;

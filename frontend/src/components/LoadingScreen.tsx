import React from 'react';
import { BookLoader, BookAsciiIcon } from './ui/BookLoader';

interface LoadingScreenProps {
  message?: string;
  subtext?: string;
}

export default function LoadingScreen({
  message = 'Cloud PDF',
  subtext = 'Synchronizing workspace…',
}: LoadingScreenProps) {
  return (
    <div className="min-h-screen w-screen flex flex-col items-center justify-center bg-[#fbfbfb] dark:bg-[#0c0c0c] text-stone-900 dark:text-stone-100 selection:bg-[#fa5d19]/20">
      <div className="flex flex-col items-center justify-center p-8">
        <div className="flex items-center gap-3 mb-6">
          <div className="p-2 rounded-xl bg-[#fa5d19]/10 text-[#fa5d19]">
            <BookAsciiIcon size={24} animated color="brand" />
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-stone-900 dark:text-stone-100 font-sans">
            {message}
          </h1>
        </div>

        <BookLoader
          size="sm"
          color="brand"
          speed="normal"
          showGlow
          progress={true}
          subtext={subtext}
        />
      </div>
    </div>
  );
}
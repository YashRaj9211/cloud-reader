import React, { useState } from "react";

/**
 * A place for a transparent PNG from public/library/.
 * While the file is missing, development builds show a dashed box with its name
 * so the space is visible; production builds show nothing.
 */
export const AssetSlot: React.FC<{
  file: string;
  className?: string;
  imgClassName?: string;
}> = ({ file, className = "", imgClassName = "" }) => {
  const [missing, setMissing] = useState(false);

  if (missing) {
    if (!import.meta.env.DEV) return null;
    return (
      <div
        className={`${className} rounded-3xl border-2 border-dashed border-black/20 dark:border-white/20 grid place-items-center text-center p-4 text-[12px] text-black/40 dark:text-white/40`}
        aria-hidden
      >
        public/library/{file}
      </div>
    );
  }

  return (
    <img
      src={`/library/${file}`}
      alt=""
      aria-hidden
      draggable={false}
      onError={() => setMissing(true)}
      className={`${className} ${imgClassName} object-contain select-none`}
    />
  );
};

export default AssetSlot;

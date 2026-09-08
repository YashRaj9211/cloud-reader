import React from 'react';
import { BookAsciiIcon, BookLoader } from './BookLoader';

export interface SpinnerProps {
  size?: 'sm' | 'md' | 'lg';
  className?: string;
  variant?: 'spinner' | 'book';
}

export const Spinner: React.FC<SpinnerProps> = ({
  size = 'md',
  className = '',
  variant = 'spinner',
}) => {
  if (variant === 'book') {
    const iconSize = size === 'sm' ? 16 : size === 'lg' ? 32 : 20;
    return <BookAsciiIcon size={iconSize} className={className} animated />;
  }

  const sizeMap = {
    sm: 'w-3.5 h-3.5 border-2',
    md: 'w-5 h-5 border-2',
    lg: 'w-8 h-8 border-3',
  };

  return (
    <div
      className={`inline-block animate-spin rounded-full border-solid border-current border-t-transparent ${sizeMap[size]} text-[#fa5d19] ${className}`}
      role="status"
      aria-label="loading"
    />
  );
};

export { BookLoader, BookAsciiIcon };

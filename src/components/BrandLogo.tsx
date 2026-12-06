import React from 'react';

interface BrandLogoProps {
  /** Compact lockup for top header & footer, or full emblem card for the sign-in screen */
  variant?: 'header' | 'footer' | 'hero';
  className?: string;
}

/**
 * Displays the official GADSA Cyber Timer logo together with the retained
 * "GADSA CYBER TIMER" and "Gadsa Systems Commercial SaaS" branding on purple
 * headers/footers with bright yellow typography.
 */
export const BrandLogo: React.FC<BrandLogoProps> = ({ variant = 'header', className = '' }) => {
  if (variant === 'hero') {
    return (
      <div
        className={`inline-flex flex-col items-start gap-3 ${className}`}
      >
        <div className="bg-white rounded-2xl p-3 shadow-lg border-2 border-yellow-300/80 inline-block">
          <img
            src="/assets/gadsa-cyber-timer-logo.svg"
            alt="GADSA Cyber Timer — Smart Cyber Cafe Management"
            referrerPolicy="no-referrer"
            className="w-60 sm:w-72 h-auto block"
          />
        </div>
      </div>
    );
  }

  const isFooter = variant === 'footer';

  return (
    <div className={`flex items-center gap-3 shrink-0 ${className}`}>
      <div
        className={`bg-white rounded-lg border border-yellow-300/80 shadow-xs flex items-center justify-center shrink-0 overflow-hidden ${
          isFooter ? 'p-1 h-9 w-14' : 'p-1 h-10 w-16'
        }`}
      >
        <img
          src="/assets/gadsa-cyber-timer-logo.svg"
          alt="GADSA Cyber Timer Logo"
          referrerPolicy="no-referrer"
          className="h-full w-full object-contain block"
        />
      </div>
      <div className="leading-tight">
        <div
          className={`font-bold tracking-wide text-yellow-300 whitespace-nowrap ${
            isFooter ? 'text-xs sm:text-sm' : 'text-sm sm:text-base'
          }`}
        >
          GADSA CYBER TIMER
        </div>
        <div
          className={`text-yellow-200/95 font-medium whitespace-nowrap ${
            isFooter ? 'text-[10px] sm:text-[11px]' : 'text-[11px]'
          }`}
        >
          Gadsa Systems Commercial SaaS
        </div>
      </div>
    </div>
  );
};

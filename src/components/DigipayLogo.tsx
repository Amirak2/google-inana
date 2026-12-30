import React from 'react';

/** DigiPay's own blue, set inline because the light theme recolours the site's colour classes. */
export const DIGIPAY_BLUE = '#1159FC';

/** DigiPay's official blue wordmark on a white plate, so it stays readable on the dark theme and on blue. */
export const DigipayLogo: React.FC<{ className?: string }> = ({ className = 'h-4' }) => (
  <span className="inline-flex shrink-0 items-center rounded-lg px-2 py-1.5" style={{ background: '#fff' }}>
    <img src="/digipay-logo.svg" alt="دیجی‌پی" width={78} height={20} className={`${className} w-auto`} />
  </span>
);

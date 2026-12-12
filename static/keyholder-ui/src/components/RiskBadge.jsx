import React from 'react';

// Each level has a word and a symbol as well as a colour, so it reads without colour too.
const LEVELS = {
  red: { label: 'High risk', symbol: '▲', className: 'kh-badge-red' },
  amber: { label: 'Some risk', symbol: '◆', className: 'kh-badge-amber' },
  green: { label: 'Covered', symbol: '●', className: 'kh-badge-green' },
  none: { label: 'Not enough data', symbol: '○', className: 'kh-badge-none' },
};

export default function RiskBadge({ level }) {
  const info = LEVELS[level] || LEVELS.none;
  return (
    <span className={`kh-badge ${info.className}`}>
      <span aria-hidden="true">{info.symbol}</span> {info.label}
    </span>
  );
}

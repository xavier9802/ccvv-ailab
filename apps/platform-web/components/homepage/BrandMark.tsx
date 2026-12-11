'use client';

import { useId } from 'react';

export interface BrandMarkProps {
  className?: string;
  label?: string;
}

export function BrandMark({
  className = 'brand-mark',
  label = 'CCVV AILAB',
}: BrandMarkProps) {
  const uid = useId().replace(/:/g, '');
  const legId = `${uid}-leg`;
  const rightId = `${uid}-right`;
  const orbitId = `${uid}-orbit`;
  const starId = `${uid}-star`;

  return (
    <svg
      className={className}
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 360 270"
      role="img"
      aria-label={label}
    >
      <defs>
        <linearGradient id={legId} x1=".1" y1="0" x2=".65" y2="1">
          <stop stopColor="#31B7FA" />
          <stop offset=".42" stopColor="#086FF3" />
          <stop offset="1" stopColor="#0756DD" />
        </linearGradient>
        <linearGradient id={rightId} x1=".15" y1="0" x2=".7" y2="1">
          <stop stopColor="#0855CE" />
          <stop offset=".45" stopColor="#45B6F5" />
          <stop offset="1" stopColor="#087FF5" />
        </linearGradient>
        <linearGradient id={orbitId} x1="0" y1=".6" x2="1" y2=".4">
          <stop stopColor="#84D0F9" />
          <stop offset=".45" stopColor="#E4F6FF" />
          <stop offset="1" stopColor="#108EF9" />
        </linearGradient>
        <linearGradient id={starId} x1="0" y1="0" x2="1" y2="1">
          <stop stopColor="#3CBFFF" />
          <stop offset="1" stopColor="#096AF1" />
        </linearGradient>
      </defs>
      <path
        d="M153 75C67 107 6 157 12 190C17 218 73 212 116 197L121 181C80 198 39 201 34 183C27 161 77 118 153 83Z"
        fill={`url(#${orbitId})`}
      />
      <path
        d="M179 24C201 13 221 27 234 48L330 235Q339 254 320 254H274Q258 254 250 239L179 101 120 235Q113 254 96 254H57Q37 254 46 235L139 54Q153 27 179 24Z"
        fill={`url(#${legId})`}
      />
      <path
        d="M194 24Q218 28 234 53L330 235Q339 254 320 254H274Q258 254 250 239L179 101 190 76Q205 39 194 24Z"
        fill={`url(#${rightId})`}
      />
      <path
        d="M14 179C-1 213 43 224 104 209C194 187 288 133 317 91C283 122 213 162 139 184C72 204 29 207 19 191Z"
        fill={`url(#${orbitId})`}
      />
      <path
        d="M321 23Q327 46 346 50Q327 56 321 77Q316 56 295 50Q316 44 321 23Z"
        fill={`url(#${starId})`}
      />
    </svg>
  );
}

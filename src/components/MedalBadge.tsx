import type { AchievementId } from '../types/trazik';

interface MedalBadgeProps {
  id: AchievementId;
  unlocked: boolean;
  size?: 'sm' | 'md' | 'lg';
}

const SIZE_MAP = {
  sm: 52,
  md: 68,
  lg: 104,
};

const PALETTE: Record<
  AchievementId,
  { rimA: string; rimB: string; coreA: string; coreB: string; ribbon: string }
> = {
  first_workout: {
    rimA: '#E0C8FF',
    rimB: '#7C3AED',
    coreA: '#A259FF',
    coreB: '#4C1D95',
    ribbon: '#6D28D9',
  },
  weekly_streak: {
    rimA: '#A7F3D0',
    rimB: '#059669',
    coreA: '#34D399',
    coreB: '#065F46',
    ribbon: '#047857',
  },
  monthly_streak: {
    rimA: '#FDE68A',
    rimB: '#D97706',
    coreA: '#FBBF24',
    coreB: '#92400E',
    ribbon: '#B45309',
  },
  milestone_5: {
    rimA: '#BAE6FD',
    rimB: '#0284C7',
    coreA: '#38BDF8',
    coreB: '#075985',
    ribbon: '#0369A1',
  },
  milestone_10: {
    rimA: '#F5D0FE',
    rimB: '#9333EA',
    coreA: '#C084FC',
    coreB: '#581C87',
    ribbon: '#7E22CE',
  },
  milestone_25: {
    rimA: '#FED7AA',
    rimB: '#EA580C',
    coreA: '#FB923C',
    coreB: '#9A3412',
    ribbon: '#C2410C',
  },
};

export function MedalBadge({ id, unlocked, size = 'md' }: MedalBadgeProps) {
  const px = SIZE_MAP[size];
  const colors = PALETTE[id];
  const uid = `${id}_${size}_${unlocked ? 'on' : 'off'}`;

  const renderGlyph = () => {
    const stroke = unlocked ? '#FFFFFF' : 'rgba(207, 200, 221, 0.48)';
    if (id === 'first_workout') {
      return (
        <path
          d="M32 23L34.7 28.6L40.9 29.5L36.4 33.8L37.5 40L32 37.1L26.5 40L27.6 33.8L23.1 29.5L29.3 28.6Z"
          fill={unlocked ? '#FFFFFF' : 'none'}
          stroke={stroke}
          strokeWidth="1.8"
          strokeLinejoin="round"
        />
      );
    }
    if (id === 'weekly_streak') {
      return (
        <path
          d="M33.5 22L25.5 33H32L30.5 42L38.5 31H32L33.5 22Z"
          fill={unlocked ? '#FFFFFF' : 'none'}
          stroke={stroke}
          strokeWidth="1.8"
          strokeLinejoin="round"
        />
      );
    }
    if (id === 'monthly_streak') {
      return (
        <path
          d="M23 38H41L42.5 27L36.5 31.5L32 24L27.5 31.5L21.5 27L23 38Z"
          fill={unlocked ? '#FFFFFF' : 'none'}
          stroke={stroke}
          strokeWidth="1.8"
          strokeLinejoin="round"
        />
      );
    }
    const label = id === 'milestone_5' ? '5' : id === 'milestone_10' ? '10' : '25';
    return (
      <text
        x="32"
        y="36.5"
        textAnchor="middle"
        fill={stroke}
        fontSize={label.length > 1 ? '13.5' : '15.5'}
        fontWeight="800"
        fontFamily="Poppins, sans-serif"
      >
        {label}
      </text>
    );
  };

  return (
    <svg
      width={px}
      height={px}
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      className={unlocked ? 'shrink-0 drop-shadow-[0_6px_14px_rgba(0,0,0,0.35)]' : 'shrink-0 opacity-55'}
    >
      <defs>
        <linearGradient id={`rim_${uid}`} x1="12" y1="14" x2="52" y2="56" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor={unlocked ? colors.rimA : 'rgba(207, 200, 221, 0.35)'} />
          <stop offset="100%" stopColor={unlocked ? colors.rimB : 'rgba(110, 96, 145, 0.35)'} />
        </linearGradient>
        <linearGradient id={`core_${uid}`} x1="18" y1="18" x2="46" y2="50" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor={unlocked ? colors.coreA : 'rgba(50, 28, 106, 0.45)'} />
          <stop offset="100%" stopColor={unlocked ? colors.coreB : 'rgba(19, 11, 45, 0.7)'} />
        </linearGradient>
      </defs>

      {/* Top Ribbon */}
      <path
        d="M22 6H30L33 17H25L22 6Z"
        fill={unlocked ? colors.ribbon : 'rgba(110, 96, 145, 0.28)'}
      />
      <path
        d="M42 6H34L31 17H39L42 6Z"
        fill={unlocked ? colors.rimB : 'rgba(80, 68, 110, 0.28)'}
      />

      {/* Outer Medal Ring */}
      <circle cx="32" cy="34" r="20" fill={`url(#rim_${uid})`} />
      {/* Inner Face */}
      <circle
        cx="32"
        cy="34"
        r="16"
        fill={`url(#core_${uid})`}
        stroke={unlocked ? 'rgba(255,255,255,0.28)' : 'rgba(207,200,221,0.18)'}
        strokeWidth="1.2"
      />
      {renderGlyph()}
    </svg>
  );
}

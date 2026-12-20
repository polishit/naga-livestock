import animate from 'tailwindcss-animate';
import type { Config } from 'tailwindcss';

export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    container: { center: true, padding: '1rem' },
    extend: {
      fontFamily: {
        sans: ['Plus Jakarta Sans Variable', 'Plus Jakarta Sans', 'ui-sans-serif', 'system-ui', 'sans-serif'],
      },
      colors: {
        border: 'hsl(var(--border))',
        input: 'hsl(var(--input))',
        ring: 'hsl(var(--ring))',
        background: 'hsl(var(--background))',
        foreground: 'hsl(var(--foreground))',
        primary: { DEFAULT: 'hsl(var(--primary))', foreground: 'hsl(var(--primary-foreground))' },
        secondary: { DEFAULT: 'hsl(var(--secondary))', foreground: 'hsl(var(--secondary-foreground))' },
        destructive: { DEFAULT: 'hsl(var(--destructive))', foreground: 'hsl(var(--destructive-foreground))' },
        muted: { DEFAULT: 'hsl(var(--muted))', foreground: 'hsl(var(--muted-foreground))' },
        accent: { DEFAULT: 'hsl(var(--accent))', foreground: 'hsl(var(--accent-foreground))' },
        card: { DEFAULT: 'hsl(var(--card))', foreground: 'hsl(var(--card-foreground))' },
        // Navigation: white panel, sage text, the selected page in sage (same color as every button).
        sidebar: {
          DEFAULT: '#ffffff',
          ink: '#3F5A49',
          muted: '#64748b',
          hover: '#F3F6F4',
          active: '#ffffff',
          activeBg: '#5D7C69',
          accent: '#5D7C69',
        },
        // One green, used everywhere: sage #5D7C69.
        nav: { DEFAULT: '#5D7C69', deep: '#4A6555', text: '#ffffff', soft: '#EEF3EF', active: '#5D7C69' },
        // strong = buttons and active states (white text passes WCAG AA contrast)
        brand: {
          DEFAULT: '#5D7C69',
          strong: '#5D7C69',
          dark: '#3F5A49',
          deep: '#2F4A3A',
          mid: '#5D7C69',
          light: '#EEF3EF',
          soft: '#D6E2DA',
        },
      },
      borderRadius: { lg: 'var(--radius)', md: 'calc(var(--radius) - 2px)', sm: 'calc(var(--radius) - 4px)' },
      boxShadow: {
        card: '0 1px 2px rgba(16,24,40,.04), 0 1px 3px rgba(16,24,40,.05)',
        pop: '0 12px 32px -8px rgba(16,24,40,.18), 0 4px 8px -4px rgba(16,24,40,.08)',
      },
    },
  },
  plugins: [animate],
} satisfies Config;

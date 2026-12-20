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
        // Older name of the menu colors (same values as nav).
        sidebar: {
          DEFAULT: '#F5F5F5',
          ink: '#5D7C69',
          muted: '#64748b',
          hover: '#E6ECE8',
          active: '#1B472D',
          activeBg: '#9CAEA3',
          accent: '#9CAEA3',
        },
        // The one light grey of every page background and soft panel.
        paper: '#F5F5F5',
        // The menus: light panel, sage words, the selected page in the shade green.
        nav: { DEFAULT: '#F5F5F5', ink: '#5D7C69', active: '#1B472D', select: '#9CAEA3', line: '#DFE7DF' },
        // One green for buttons and links: sage #5D7C69 (white text on it passes WCAG AA).
        brand: {
          DEFAULT: '#5D7C69',
          strong: '#5D7C69',
          dark: '#3F5A49',
          deep: '#123522',
          select: '#9CAEA3',
          line: '#DFE7DF',
          tile: '#E8F3E9',
          mid: '#5D7C69',
          light: '#E8F3E9',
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

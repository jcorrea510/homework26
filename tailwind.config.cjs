// Same defaults the Tailwind Play CDN used. Classes are read from the page markup and
// from the app's JavaScript, which builds some elements' class names in code.
// Text sizes and corner radii point at the design tokens in src/styles/tokens.css, so
// text-xs / rounded-lg in markup land on the same scale as the app's own CSS.
module.exports = {
  content: ['./index.html', './src/app/**/*.js'],
  theme: {
    extend: {
      fontSize: {
        xs: ['var(--fs-footnote)', { lineHeight: 'var(--lh-footnote)' }],   // was 12px
        sm: ['var(--fs-body)', { lineHeight: 'var(--lh-body)' }],           // was 14px
        base: ['var(--fs-headline)', { lineHeight: 'var(--lh-headline)' }], // was 16px
        lg: ['var(--fs-headline)', { lineHeight: 'var(--lh-headline)' }],   // was 18px
        xl: ['var(--fs-title3)', { lineHeight: 'var(--lh-title3)' }],       // was 20px
        '2xl': ['var(--fs-title1)', { lineHeight: 'var(--lh-title1)' }],    // was 24px
      },
      borderRadius: {
        DEFAULT: 'var(--r-xs)', sm: 'var(--r-xs)', md: 'var(--r-xs)',
        lg: 'var(--r-sm)', xl: 'var(--r-md)', '2xl': 'var(--r-lg)', '3xl': 'var(--r-card)',
      },
    },
  },
  plugins: [],
};

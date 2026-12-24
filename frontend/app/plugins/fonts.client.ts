// The Chinese and Japanese @font-face lists are long (hundreds of unicode ranges, 340 KB), so they
// are fetched beside the page instead of holding up its first paint. Until then text uses a system
// font, as it does anyway while a font file loads (font-display: swap).
export default defineNuxtPlugin(() => {
  void import('@fontsource-variable/noto-sans-tc/wght.css')
  void import('@fontsource-variable/noto-sans-jp/wght.css')
  void import('@fontsource/noto-serif-tc/900.css')
})

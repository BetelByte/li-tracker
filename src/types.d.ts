/** CSS is bundled as a text string so the host only needs to load dist/frontend.js. */
declare module '*.css' {
  const css: string
  export default css
}

/** A style sheet imported as its text, minified in the build (vite's ?inline): core's. */
declare module '*.css?inline' {
  const text: string;
  export default text;
}

export const RendererScheme = "pollux";
export const RendererHost = "app";
export const RendererUrl = `${RendererScheme}://${RendererHost}/index.html`;

export function rendererCsp(development = false): string {
  const script = development ? " 'unsafe-inline'" : ""; // Vite's React refresh preamble.
  return [
    "default-src 'self'",
    `script-src 'self' 'wasm-unsafe-eval'${script}`,
    "connect-src 'self'",
    "img-src 'self' data:",
    "media-src 'self' blob:",
    "font-src 'self' data:",
    "style-src 'self' 'unsafe-inline'",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'none'",
  ].join("; ");
}

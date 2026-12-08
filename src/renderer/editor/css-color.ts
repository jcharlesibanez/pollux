const hexByte = (value: number): string =>
  Math.round(Math.min(255, Math.max(0, value)))
    .toString(16)
    .padStart(2, "0");

/** `#rrggbb` when opaque, `#rrggbbaa` otherwise: the forms Monaco's theme colors accept. */
export function rgbaToHex(r: number, g: number, b: number, a = 255): string {
  const rgb = `#${hexByte(r)}${hexByte(g)}${hexByte(b)}`;
  return a >= 255 ? rgb : `${rgb}${hexByte(a)}`;
}

let context: CanvasRenderingContext2D | null = null;

/**
 * Converts any CSS color (named, rgb(), hsl(), oklch(), color-mix(), ...) to hex by painting
 * one pixel, so theme authors can use whatever color syntax they like. Returns `null` for
 * values that aren't colors.
 */
export function cssColorToHex(value: string): string | null {
  const color = value.trim();
  if (color === "" || !CSS.supports("color", color)) return null;
  context ??= document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  if (!context) return null;
  context.clearRect(0, 0, 1, 1);
  context.fillStyle = color;
  context.fillRect(0, 0, 1, 1);
  const [r = 0, g = 0, b = 0, a = 0] = context.getImageData(0, 0, 1, 1).data;
  return rgbaToHex(r, g, b, a);
}

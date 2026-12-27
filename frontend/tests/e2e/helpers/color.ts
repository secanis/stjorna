import type { Locator } from '@playwright/test';

export type ColorProp = 'color' | 'backgroundColor';

/**
 * Tailwind v4 emits colors in oklch(), so getComputedStyle() no longer
 * returns the rgb() strings the tests assert against. Convert the computed
 * value through a 1×1 canvas to the equivalent sRGB value.
 */
export async function computedColors(
  locator: Locator,
  props: ColorProp[] = ['color', 'backgroundColor'],
): Promise<Record<ColorProp, string>> {
  return locator.evaluate((el, properties) => {
    const canvas = document.createElement('canvas');
    canvas.width = 1;
    canvas.height = 1;
    const ctx = canvas.getContext('2d')!;
    const toRgb = (css: string) => {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = '#000';
      ctx.fillStyle = css;
      ctx.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
      return a === 255
        ? `rgb(${r}, ${g}, ${b})`
        : `rgba(${r}, ${g}, ${b}, ${Number((a / 255).toFixed(3))})`;
    };
    const style = getComputedStyle(el);
    return Object.fromEntries(properties.map((p) => [p, toRgb(style[p])]));
  }, props) as Promise<Record<ColorProp, string>>;
}

export async function computedColor(
  locator: Locator,
  prop: ColorProp = 'color',
): Promise<string> {
  const colors = await computedColors(locator, [prop]);
  return colors[prop];
}

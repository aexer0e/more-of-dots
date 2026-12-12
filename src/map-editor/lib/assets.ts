import { TEAM_COLORS, type TeamColor } from './constants';
const appIcon = new URL('../assets/WarOfDots_icon.png', import.meta.url).href;
const logo = new URL('../assets/logo.png', import.meta.url).href;
const city = new URL('../assets/city_icon.png', import.meta.url).href;
const capital = new URL('../assets/capital.png', import.meta.url).href;
const fill = new URL('../assets/fill_icon.svg', import.meta.url).href;

// Unit and flag artwork for every side colour (scripts/recolor-sides.mjs makes sides 5 to 10).
const art = import.meta.glob('../assets/*_{inf1,tank1,flag}.png', { eager: true, query: '?url', import: 'default' }) as Record<string, string>;
const shocks = import.meta.glob('../assets/*_shock.svg', { eager: true, query: '?url', import: 'default' }) as Record<string, string>;

export const uiAssets = {
  appIcon,
  logo,
  city,
  capital,
  fill,
};

export const spriteAssets = Object.fromEntries(TEAM_COLORS.map((color) => [color, {
  motorised: shocks[`../assets/${color}_shock.svg`],
  infantry: art[`../assets/${color}_inf1.png`],
  tank: art[`../assets/${color}_tank1.png`],
}])) as Record<TeamColor, { motorised: string; infantry: string; tank: string }>;

export const flagAssets = Object.fromEntries(TEAM_COLORS.map((color) => [color, art[`../assets/${color}_flag.png`]])) as Record<TeamColor, string>;

const imageCache = new Map<string, HTMLImageElement>();

export function getCachedImage(src: string) {
  let image = imageCache.get(src);
  if (!image) {
    image = new Image();
    image.src = src;
    imageCache.set(src, image);
  }
  return image;
}

export async function preloadImages(sources: string[]) {
  await Promise.all(
    sources.map(
      (source) =>
        new Promise<void>((resolve) => {
          const image = getCachedImage(source);
          if (image.complete) {
            resolve();
            return;
          }
          image.onload = () => resolve();
          image.onerror = () => resolve();
        }),
    ),
  );
}

// Ask the server for a resized copy of the shop's own photos; other URLs are left as-is.
export function sizedImage(src: string, width: number) {
  if (!/^\/(products|media\/products)\//.test(src)) return src;
  return `${src}${src.includes('?') ? '&' : '?'}w=${width}`;
}

/** Attributes of a collection cover on the home page; the browser picks the size that fits the screen.
 *  The server preloads the first cover with the same values, so the two must stay together. */
export function coverImageSource(src: string, first: boolean) {
  const small = sizedImage(src, 480);
  return {
    src: small,
    srcSet: small === src ? undefined : `${small} 480w, ${sizedImage(src, 960)} 960w`,
    sizes: `(min-width: 1024px) ${first ? 600 : 300}px, (min-width: 640px) 46vw, 62vw`,
  };
}

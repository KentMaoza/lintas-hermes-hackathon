/**
 * Rasterize the brand SVGs → PNG launcher icons (P4 / TWA + PWA install quality).
 *
 * Run with `pnpm --filter @lintas/app gen:icons` whenever icon.svg / icon-maskable.svg change.
 * Uses @resvg/resvg-js (WASM/prebuilt — no ImageMagick/Inkscape system dependency). Outputs:
 *   public/icon-192.png            — standard 192 (manifest + favicon-ish)
 *   public/icon-512.png            — standard 512 (manifest + store source)
 *   public/icon-512-maskable.png   — full-bleed maskable 512 (Android adaptive icon)
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { Resvg } from '@resvg/resvg-js';

const pub = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');

function render(svgFile, size, outFile) {
  const svg = readFileSync(join(pub, svgFile), 'utf8');
  const png = new Resvg(svg, { fitTo: { mode: 'width', value: size } }).render().asPng();
  writeFileSync(join(pub, outFile), png);
  console.log(`wrote public/${outFile} (${size}px, ${png.length} bytes)`);
}

render('icon.svg', 192, 'icon-192.png');
render('icon.svg', 512, 'icon-512.png');
render('icon-maskable.svg', 512, 'icon-512-maskable.png');

/**
 * /nav/v1.js: the bar for every other project, in one line on its pages (README.md, "The bar").
 * "v1" is a promise: the line on those sites goes on working. A change that breaks it is v2.
 */
import type { APIRoute } from 'astro';
import { transform } from 'esbuild';
import { barHtml } from '../../bar/html';
import { barScript } from '../../bar/script';
import embed from '../../bar/embed.js?raw';
import wire from '../../bar/wire.js?raw';
import own from '../../bar/bar.css?raw';
import tokens from '../../styles/swarnil/tokens.css?raw';
import base from '../../styles/swarnil/base.css?raw';
import layout from '../../styles/swarnil/layout.css?raw';
import face from '../../styles/swarnil/face.css?raw';
import icon from '../../styles/swarnil/icon.css?raw';
import mark from '../../styles/swarnil/mark.css?raw';
import btn from '../../styles/swarnil/btn.css?raw';
import fold from '../../styles/swarnil/fold.css?raw';
import foot from '../../styles/swarnil/foot.css?raw';
import bar from '../../styles/swarnil/bar.css?raw';
import { barLogin, site } from '../../site.config';

export const GET: APIRoute = async () => {
  const made = barScript({
    html: barHtml(site.bar, barLogin),
    css: [tokens, base, layout, icon, mark, face, btn, fold, foot, bar, own],
    embed,
    wire,
    places: site.bar,
    projects: site.projects.map(({ url }) => new URL(url).origin),
  });
  const { code } = await transform(made, { minify: true, target: 'es2022' });
  return new Response(code, { headers: { 'Content-Type': 'text/javascript; charset=utf-8' } });
};

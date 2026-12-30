# imswarnil.com

My personal site: static pages built with Astro, and a small API for the newsletter,
comments and messages. Signing in is a project of its own, at `login.imswarnil.com`.

| Folder | What is in it |
| --- | --- |
| `apps/web` | The site. The look is the [Swarnil Design System](https://design.imswarnil.com) |
| `infra` | The AWS side, as code (CDK), and the API's functions |
| `edge` | The Cloudflare Workers in front: staging, the real site, www, and where old addresses went |

```bash
npm ci
cp aws-identity.example.json aws-identity.json   # dummy values are enough to build and test
npm run dev      # the site, with a stand-in for the API: no AWS needed
npm run check    # lint, types, tests, build and page checks
npm run emails   # every email the site can send, written to a temporary folder
```

## The bar

Every project shows the same bar: the places, light or dark, and "Sign in" or the person's name. It is
written once (`apps/web/src/bar`, places in `apps/web/site.json`). Another site needs one line:

```html
<script src="https://imswarnil.com/nav/v1.js" defer></script>
```

- It stands first in the page, or where `<swarnil-bar></swarnil-bar>` is written. Its rules and the
  page's never touch each other. `swarnil-bar:not(:defined) { display: block; height: 68px }` in the
  page's own CSS keeps its room free while it loads.
- It marks the place it is on by itself. `data-here="Projects"` on the script says otherwise.
- The theme button sets `data-sw-theme` (`light`, `dark` or nothing) on `<html>`, as the design system
  does. `data-theme="off"` takes the button away.
- To know who is signed in, the site's address has to be in the login's list (its README). Without that
  the bar works and says "Sign in".
- With a Content-Security-Policy: `script-src https://imswarnil.com`, `connect-src https://login.imswarnil.com`.

`/nav/demo/index.html` is a page with rude rules of its own, to try it on.

No key, password or account number belongs in this repository. Found a security problem? Write to
contact@imswarnil.com.

The photographs, the drawings and the words are mine and are not free to reuse. The icons are from
[Lucide](https://lucide.dev) (licence in `apps/web/src/components/icons.LICENSE.txt`); the product
marks are from Simple Icons and belong to their owners.

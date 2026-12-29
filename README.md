# imswarnil.com

My personal site: static pages built with Astro, and a small API for the newsletter and accounts.

| Folder | What is in it |
| --- | --- |
| `apps/web` | The site. The look is the [Swarnil Design System](https://design.imswarnil.com) |
| `infra` | The AWS side, as code (CDK), and the API's functions |
| `content` | Where posts and videos will go |

```bash
npm ci
cp aws-identity.example.json aws-identity.json   # dummy values are enough to build and test
npm run dev      # the site, with a stand-in for the API: no AWS needed
npm run check    # lint, types, tests, build and page checks
```

No key, password or account number belongs in this repository. Found a security problem? Write to
contact@imswarnil.com.

The photographs, the drawings and the words are mine and are not free to reuse. The icons are from
[Lucide](https://lucide.dev) (licence in `apps/web/src/components/icons.LICENSE.txt`); the product
marks are from Simple Icons and belong to their owners.

# MacroVault

MacroVault is a private calorie tracker that runs entirely in the browser. Food logs, goals, recents, and history stay in `localStorage` on the device. There is no account and no backend.

Live site: [https://bellsisterdesigns.github.io/macrovault/](https://bellsisterdesigns.github.io/macrovault/)

## Features

- Daily calorie ring with remaining calories and motivational milestones
- Daily baseline goal, today-only override, and weekly goal / daily-average view
- Automatic local-midnight reset that archives yesterday into History
- Food search through public CORS APIs (Open Food Facts and USDA FoodData Central)
- Phone camera barcode / QR scanner with manual barcode fallback
- US serving units (`oz`, `fl oz`, `cups`, `tbsp`, `tsp`, slices, pieces)
- Installable mobile PWA, including iPhone Share → Add to Home Screen

## Local development

```bash
npm install
npm run dev
```

The production build uses relative asset paths, so it works at the site root and under `/macrovault/`:

```bash
npm run build
npm run preview
```

Then open `http://127.0.0.1:4173/`.

## GitHub Pages

Pushes to `main` run `.github/workflows/deploy-pages.yml` and publish `dist/` to GitHub Pages. In the repository settings, set Pages source to **GitHub Actions** if it is not already enabled.

On iPhone, open the Pages URL in Safari, tap Share, then **Add to Home Screen**. MacroVault opens as a standalone app with no Apple ID or App Store required.

## Privacy

All tracking data stays on the device. Nutrition lookups go directly from the browser to Open Food Facts and USDA FoodData Central. No API keys are required from the user.

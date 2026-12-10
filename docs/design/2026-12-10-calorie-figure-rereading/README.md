# Showing that a calorie figure is being read again (#4497)

Since #4515 the phone keeps the last good calorie figures for up to half an hour when the server says
one of the reads behind them failed, and reads again in the background. These pictures are the three
ways the screen could say so, for the owner to choose from.

Real captures of TrainingAi Preview's own Home and Nutrition screens (`mobile/scripts/web-screens.mjs`),
dark theme, 384 px wide each, on the made-up preview seed: none of the figures is anyone's. The mark in
options 2 and 3 was switched on by hand for the capture; no failing read was produced. The web render
uses a fallback font; the phone uses Geist. Home's Nutrition card is optional and off by default; it is
switched on here so both places the figure appears are shown.

| File | Shows |
|---|---|
| `options.png` | All three, Home beside Nutrition, one row each |
| `option-1.png` | **1. Show nothing.** The figures simply stay. This is what #4515 does today |
| `option-2.png` | **2. A small spinner beside the figure, no text.** On Nutrition it is the card's existing status mark (`StatusIndicator`, `NutritionEnergyCard.tsx`), which opens details when tapped; Home gets the same spinner beside its figure |
| `option-3.png` | **3. The ring and figures dimmed, with one line:** "Checking the latest figures" |

Not shown: safe areas, the phone's own font, and what the mark looks like for the second it is usually
on screen.

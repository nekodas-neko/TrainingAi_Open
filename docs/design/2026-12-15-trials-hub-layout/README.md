# Trials hub layout and Keep / Drop (#4769)

Mockups for the owner question on the Trials hub (from the hub review behind #4768). **Static approximations, not app captures**: hand-written HTML using the app's dark green tokens (`mobile/src/shared/theme`), 384 px wide, rendered with Playwright Chromium at 2x. **The font differs**: these use a fallback sans, the phone uses Geist. Trial names are from the registry (features, not people); no real data. About 10 Trials, 3 on (Movement balance, Sleep regularity, Friends' PR wall).

| File | Shows |
|---|---|
| `layout-options.png` | All five hub layouts side by side |
| `frame-0-as-today.png` | **0. As today.** One flat list of full-size cards |
| `frame-A-grouped.png` | **A. Grouped sections** (Training, Recovery and sleep, Nutrition, Running, Friends, Body), the same cards; the More row reads "3 on" |
| `frame-B-compact-rows.png` | **B. Compact rows.** 64 dp row: name, short line, On/Off switch, chevron; grouped; tapping a row opens a sheet with today's full card (drawn open on Movement balance); the More row reads "3 on" |
| `frame-C-on-pinned.png` | **C. "On" pinned to the top.** Today's cards, the three that are on first under "On now" |
| `frame-D-search.png` | **D. A search field** above today's list |
| `keep-drop-options.png` | All three Keep / Drop treatments side by side |
| `keep-drop-1-as-today.png` | **1. As today.** No caption |
| `keep-drop-2-caption.png` | **2. A caption** under the chips: "Keep or Drop is your note for the review; it does not switch anything." |
| `keep-drop-3-switch-off-prompt.png` | **3. Drop offers to switch it off.** After Drop: "Switch it off too?" with Yes and Not now |
| `layout-options.html`, `keep-drop-options.html` | The HTML sources |
| `build.js` | Writes the HTML and renders every PNG: `node build.js` (uses the pre-installed Playwright) |

Each frame is cropped to the first screenful (780 px), with a fade at the bottom edge. The short lines on B's rows are invented for the mockup; they are not in the registry yet.

Not shown: safe areas, the real font, the bottom navigation, the sheet's open animation, the Trial screens themselves.

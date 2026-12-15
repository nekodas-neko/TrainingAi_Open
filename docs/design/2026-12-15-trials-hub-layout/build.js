/* eslint-disable @typescript-eslint/no-require-imports -- a plain Node script run by hand to re-make the mockup images */
// Builds the two HTML sheets and renders them (and each frame) to PNG.
// Run from anywhere: node build.js   (needs the pre-installed Playwright Chromium; starts no server)
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const OUT = __dirname;
// Dark tokens from mobile/src/shared/theme (green palette) and typography.ts.
const CSS = `
:root{--bg:#050c06;--surface:#09160c;--raised:#102013;--brand:#00c84e;--brandText:#00c84e;--onBrand:#000;
--brandSurface:#082d15;--brandBorder:#065423;--text:#fafafa;--muted:#b2b8b3;--border:rgba(255,255,255,.094);}
*{box-sizing:border-box;margin:0;padding:0}
body{background:#1a1a1a;font-family:"Geist","Inter","Helvetica Neue",Arial,sans-serif;color:var(--text);-webkit-font-smoothing:antialiased}
.sheet{display:flex;gap:32px;padding:32px;align-items:flex-start;width:max-content}
.col{width:384px}
.label{color:#e8e8e8;font-size:16px;line-height:22px;font-weight:600;margin-bottom:4px}
.sub{color:#9a9a9a;font-size:12px;line-height:16px;margin-bottom:12px;min-height:48px}
.frame{position:relative;width:384px;height:780px;background:var(--bg);overflow:hidden;border-radius:20px;border:1px solid #333}
.frame.short{height:auto;min-height:0}
.hdr{height:56px;display:flex;align-items:center;padding:0 16px;gap:12px}
.hdr .back{font-size:22px;color:var(--text)}
.hdr .t{font-size:20px;line-height:28px;font-weight:700}
.hdr .s{font-size:12px;color:var(--muted);line-height:16px}
.body{padding:0 16px;display:flex;flex-direction:column;gap:16px}
.muted{color:var(--muted)}
.body14{font-size:14px;line-height:20px}
.cap{font-size:12px;line-height:16px}
.card{background:var(--surface);border:1px solid var(--border);border-radius:16px;padding:16px;display:flex;flex-direction:column;gap:12px}
.card h3{font-size:16px;line-height:24px;font-weight:600}
.srow{display:flex;align-items:center;justify-content:space-between;gap:16px;font-size:14px;line-height:20px}
.sw{width:44px;height:26px;border-radius:13px;background:var(--raised);border:1px solid var(--border);position:relative;flex:none}
.sw::after{content:"";position:absolute;top:3px;left:3px;width:18px;height:18px;border-radius:9px;background:#8a8f8b}
.sw.on{background:var(--brand);border-color:var(--brand)}
.sw.on::after{left:21px;background:#fff}
.btn{border:1px solid var(--border);background:var(--surface);border-radius:12px;padding:12px 16px;min-height:48px;display:flex;align-items:center;justify-content:center;font-size:14px;line-height:20px;font-weight:500}
.chips{display:flex;gap:8px}
.chip{min-height:48px;padding:0 12px;border-radius:999px;border:1px solid var(--border);background:var(--surface);display:flex;align-items:center;font-size:12px;line-height:16px;color:var(--muted)}
.chip.sel{border-color:var(--brand);background:var(--brandSurface);color:var(--brandText)}
.note{border:1px solid var(--border);background:var(--surface);border-radius:12px;padding:12px;font-size:16px;line-height:24px;color:#7d837e;min-height:48px}
.gt{font-size:12px;line-height:16px;font-weight:600;letter-spacing:.3px;text-transform:uppercase;color:var(--muted);margin-top:4px}
.row{height:64px;display:flex;align-items:center;gap:12px;padding:0 12px;background:var(--surface);border:1px solid var(--border);border-radius:12px}
.row .n{font-size:14px;line-height:20px;font-weight:600}
.row .l{font-size:12px;line-height:16px;color:var(--muted)}
.row .tx{flex:1;min-width:0}
.onoff{display:flex;align-items:center;gap:8px;font-size:12px;color:var(--muted)}
.onoff.on{color:var(--brandText)}
.chev{color:var(--muted);font-size:18px}
.rows{display:flex;flex-direction:column;gap:8px}
.grp{display:flex;flex-direction:column;gap:8px}
.search{height:48px;border-radius:12px;border:1px solid var(--border);background:var(--surface);display:flex;align-items:center;gap:8px;padding:0 12px;color:#7d837e;font-size:16px}
.scrim{position:absolute;inset:0;background:rgba(0,0,0,.55)}
.bsheet{position:absolute;left:0;right:0;bottom:0;background:var(--raised);border-radius:20px 20px 0 0;padding:12px 16px 24px;display:flex;flex-direction:column;gap:12px;border-top:1px solid var(--border)}
.grab{width:36px;height:4px;border-radius:2px;background:#555;margin:0 auto 4px}
.more{margin-top:12px;background:var(--surface);border:1px solid var(--border);border-radius:12px;height:56px;display:flex;align-items:center;justify-content:space-between;padding:0 16px;width:384px}
.more .n{font-size:14px;font-weight:600}.more .l{font-size:12px;color:var(--muted)}
.fade{position:absolute;left:0;right:0;bottom:0;height:40px;background:linear-gradient(transparent,var(--bg))}
.prompt{display:flex;align-items:center;justify-content:space-between;gap:12px;background:var(--brandSurface);border:1px solid var(--brandBorder);border-radius:12px;padding:8px 8px 8px 12px;font-size:14px;line-height:20px}
.prompt .b{display:flex;gap:8px}
.pb{min-height:48px;padding:0 14px;border-radius:12px;display:flex;align-items:center;font-size:14px;font-weight:500;border:1px solid var(--border);background:var(--surface)}
.pb.p{background:var(--brand);color:var(--onBrand);border-color:var(--brand)}
.capt{font-size:12px;line-height:16px;color:var(--muted)}
`;

const T = {
  mb: ['Movement balance', 'Your hard sets from the last four weeks split into push, pull and legs, and upper and lower body.', 'Hard sets by body region', 'Training'],
  sl: ['Strength levels', 'Where each of your main lifts sits, from Beginner to Elite, against your body weight, and the way to the next level.', 'Beginner to Elite per lift', 'Training'],
  lc: ['Lift compare', 'Two lifts side by side over the same weeks, so you can see which one is moving.', 'Two lifts, same weeks', 'Training'],
  sr: ['Sleep regularity', 'How steady your bedtime and wake time have been over the last 30 nights.', 'Bedtime and wake spread', 'Recovery and sleep'],
  sd: ['Sleep debt', 'The hours you have slept against your own usual, added up over the last two weeks.', 'Hours behind your usual', 'Recovery and sleep'],
  pm: ['Protein by meal', 'How your protein is spread across breakfast, lunch, dinner and snacks.', 'Protein per meal', 'Nutrition'],
  rt: ['Race times and paces', 'Your best times at the usual race distances, with the pace for each.', 'Best times and paces', 'Running'],
  fp: ['Friends’ PR wall', 'The latest personal records from your friends, which you can narrow to one exercise.', 'Latest friend records', 'Friends'],
  fw: ['Friends’ week', 'What your friends trained this week, side by side with your own.', 'This week, side by side', 'Friends'],
  tm: ['Tape measurements', 'A chart over time for each tape measurement you have saved: waist, chest, arm, thigh, hip and neck.', 'Charts for each measurement', 'Body'],
};
const ON = new Set(['mb', 'sr', 'fp']);
const FLAT = ['mb', 'fp', 'tm', 'sl', 'sr', 'sd', 'lc', 'pm', 'rt', 'fw'];
const GROUPS = ['Training', 'Recovery and sleep', 'Nutrition', 'Running', 'Friends', 'Body'];

const hdr = (sub = 'Features to try') => `<div class="hdr"><span class="back">‹</span><div><div class="t">Trials</div><div class="s">${sub}</div></div></div>`;
const intro = `<div class="body14 muted">These are features to try. They do not change your plan, your scores or anything you have logged.</div><div class="cap muted" style="margin-top:-8px">Notes and choices here are kept on this phone only.</div>`;
const card = (k, o = {}) => {
  const [name, sentence] = T[k];
  const on = o.on ?? ON.has(k);
  return `<div class="card"><h3>${name}</h3><div class="body14 muted">${sentence}</div>
  <div class="srow"><span>Try ${name}</span><span class="sw ${on ? 'on' : ''}"></span></div>
  <div class="cap muted">${on ? 'Last opened 9 Dec' : 'Not opened yet'}</div>
  ${on ? '<div class="btn">Open ' + name + '</div>' : ''}
  <div class="chips"><span class="chip ${o.sel === 'keep' ? 'sel' : ''}">Keep</span><span class="chip ${o.sel === 'drop' ? 'sel' : ''}">Drop</span></div>
  ${o.caption ? '<div class="cap muted" style="margin-top:-4px">' + o.caption + '</div>' : ''}
  ${o.prompt ? '<div class="prompt"><span>Switch it off too?</span><span class="b"><span class="pb p">Yes</span><span class="pb">Not now</span></span></div>' : ''}
  <div class="note">What did you think of it?</div></div>`;
};
const frame = (inner, cls = '') => `<div class="frame ${cls}">${hdr()}<div class="body">${inner}</div><div class="fade"></div></div>`;
const col = (id, label, sub, f, extra = '') => `<div class="col" id="${id}"><div class="label">${label}</div><div class="sub">${sub}</div>${f}${extra}</div>`;
const more = `<div class="more"><div><div class="n">Trials</div><div class="l">3 on</div></div><span class="chev">›</span></div>`;
const moreNote = `<div class="capt" style="margin-top:8px">The More row, as it would read:</div>` + more;

const grouped = (render) => GROUPS.map((g) => `<div class="grp"><div class="gt">${g}</div>${FLAT.concat([]).filter((k) => T[k][3] === g).map(render).join('')}</div>`).join('');
const rowC = (k) => `<div class="row"><div class="tx"><div class="n">${T[k][0]}</div><div class="l">${T[k][2]}</div></div><span class="onoff ${ON.has(k) ? 'on' : ''}">${ON.has(k) ? 'On' : 'Off'}<span class="sw ${ON.has(k) ? 'on' : ''}"></span></span><span class="chev">›</span></div>`;

const opt0 = frame(intro + card('mb') + card('fp') + card('tm'));
const optA = frame(intro + grouped(card));
const sheetB = `<div class="scrim"></div><div class="bsheet"><div class="grab"></div>${card('mb').replace('class="card"', 'class="card" style="background:transparent;border:0;padding:0"')}</div>`;
const optB = `<div class="frame">${hdr()}<div class="body">${grouped(rowC)}</div>${sheetB}</div>`;
const onList = ['mb', 'sr', 'fp'], offList = FLAT.filter((k) => !ON.has(k));
const optC = frame(intro + `<div class="gt">On now</div>` + onList.map((k) => card(k)).join('') + `<div class="gt">Not on</div>` + offList.map((k) => card(k)).join(''));
const optD = frame(`<div class="search">⌕ <span>Search Trials</span></div>` + intro + FLAT.map((k) => card(k)).join(''));

const html1 = `<!doctype html><meta charset="utf-8"><title>Trials hub layout options</title><style>${CSS}</style><div class="sheet">
${col('f0', '0. As today', 'One flat list of full-size cards.', opt0)}
${col('fA', 'A. Grouped sections', 'The same cards under headings. The More row’s subtitle reads “3 on”.', optA, moreNote)}
${col('fB', 'B. Compact rows', '64 dp rows with a switch and chevron. Tapping a row opens a sheet with today’s full card (shown open on Movement balance). Also grouped; More row reads “3 on”.', optB, moreNote)}
${col('fC', 'C. “On” pinned to the top', 'Today’s cards, with the Trials that are on listed first under “On now”.', optC)}
${col('fD', 'D. A search field', 'A search field above today’s list.', optD)}
</div>`;

const cardFrame = (o) => `<div class="frame short" style="padding-bottom:16px">${hdr()}<div class="body">${card('sd', o)}</div></div>`;
const html2 = `<!doctype html><meta charset="utf-8"><title>Keep and Drop options</title><style>${CSS}</style><div class="sheet">
${col('k1', '1. As today', 'No caption. Keep and Drop are chips and do nothing else.', cardFrame({ sel: 'drop' }))}
${col('k2', '2. A caption', 'A line under the chips says what Keep and Drop are for.', cardFrame({ sel: 'drop', caption: 'Keep or Drop is your note for the review; it does not switch anything.' }))}
${col('k3', '3. Drop offers to switch it off', 'Shown on a Trial that is on: after Drop, a one-line prompt asks whether to switch it off.', cardFrame({ sel: 'drop', prompt: true, on: true }))}
</div>`;

fs.writeFileSync(path.join(OUT, 'layout-options.html'), html1);
fs.writeFileSync(path.join(OUT, 'keep-drop-options.html'), html2);

(async () => {
  const browser = await chromium.launch();
  const render = async (file, png, ids) => {
    const page = await browser.newPage({ viewport: { width: 1000, height: 200 }, deviceScaleFactor: 2 });
    await page.goto('file://' + path.join(OUT, file));
    await page.screenshot({ path: path.join(OUT, png), fullPage: true });
    for (const [id, name] of ids) {
      await page.locator('#' + id).screenshot({ path: path.join(OUT, name) });
    }
    await page.close();
  };
  await render('layout-options.html', 'layout-options.png', [['f0', 'frame-0-as-today.png'], ['fA', 'frame-A-grouped.png'], ['fB', 'frame-B-compact-rows.png'], ['fC', 'frame-C-on-pinned.png'], ['fD', 'frame-D-search.png']]);
  await render('keep-drop-options.html', 'keep-drop-options.png', [['k1', 'keep-drop-1-as-today.png'], ['k2', 'keep-drop-2-caption.png'], ['k3', 'keep-drop-3-switch-off-prompt.png']]);
  await browser.close();
})();

export interface ChangelogEntry {
  version: string;
  date: string;
  changes: string[];
}

export const CHANGELOG: ChangelogEntry[] = [
  {
    version: "1.562.0",
    date: "2027-01-01",
    changes: [
      "AI program builder: the phase structure you pick is now the one used. Before, your training goal's own structure replaced it.",
      "Programs: changing a phase's length while building a program no longer drops the style set for your secondary lifts.",
      "Automatic programs: the server can now hold a block length, such as 8 weeks, and splits the phases to fit. The Preview app gets the choice in the build after this release. Programs you already have do not change.",
      "TrainingAi Preview, program builder: Muscle focus has Select all and Clear all. New Preview build.",
      "TrainingAi Preview, friends: you can send a training program to a friend once they agree. It arrives switched off. New Preview build.",
    ],
  },
  {
    version: "1.561.0",
    date: "2026-12-30",
    changes: [
      "Automatic programs: when a program has finished its last phase, Home now says so and offers a new block. Until you start one, workouts are ordinary ones labelled Between blocks. New Preview build.",
      "Body Battery: a finished day is now stored from the whole day. Before, it kept whatever the app last read, often a morning value. Heart rate, a workout or sleep that arrives later updates it.",
      "Meal plans: a planned meal now shows the calories that logging it adds. Before, it could show more. A scanned or described meal does the same on its review screen.",
      "Automatic programs: the phase and weights a workout started with now stay on screen until it ends. Before, they moved to the next session after your first set. New Preview build.",
      "Coach: it no longer offers to change sessions per cycle on an automatic program, where that did nothing.",
      "TrainingAi Preview, food: an amount that is too small or too large now says why, and Save waits. Before, the old amount was logged without a word. New Preview build.",
      "TrainingAi Preview, food: a scanned ingredient under half a gram is now saved with the right calories for its weight. Before, choosing it again logged far too few. New Preview build.",
      "TrainingAi Preview, workouts: after you choose to deload or train in full, Start waits for the final list. A program that can't be saved says what to correct. In history, a lift whose sets had different weights shows the range. New Preview build.",
      "TrainingAi Preview, activities: the calories on a recording you haven't saved yet are marked as an estimate. New Preview build.",
      "TrainingAi Preview, assistant keys: a key can now be limited to one day's nutrition totals. New Preview build.",
      "Behind the scenes: the server is ready for sending a program to a friend. The Preview app gets it in the build after this release.",
    ],
  },
  {
    version: "1.560.0",
    date: "2026-12-29",
    changes: [
      "Food: alcohol in a drink you photograph or describe now counts. Before, a beer or wine was saved with too few calories. Foods you saved earlier are not changed.",
      "Meal plans: a saved drink or other saved food in a plan now counts with its full calories, so the plan leaves less room for other food. Before, logging it counted more than the plan said.",
      "AI-planned programs: after a break of 14 days or more, hard sets and missed reps from before the break no longer lower your weights or reach the next plan. Your records stay as they are.",
      "Automatic programs: only the program's own workouts move it forward, and every screen now names the same phase.",
      "Weight and steps: when a second reading arrives for the same day, the body composition from the first is kept, and the larger step count wins.",
      "Oura: tags and rest mode are now collected. Nothing uses them yet.",
      "Assistant keys: the server can now limit a key to one day's nutrition totals. The Preview app gets that choice in the build after this release.",
      "TrainingAi Preview, sign-in and sync: when the phone's date is wrong, the app now asks you to check the date and time, and keeps you signed in. Before, it signed you out or blamed your connection. New Preview build.",
      "TrainingAi Preview, Home: the gap under the Energy dial is closed. The ring's battery card averages charges over 30 days. New Preview build.",
      "TrainingAi Preview, Light theme: coloured words on tinted cards are easier to read. New Preview build.",
    ],
  },
  {
    version: "1.559.0",
    date: "2026-12-28",
    changes: [
      "Sleep Score: the heart-rate variability part now uses the app's own overnight figure instead of the one Oura averages. New nights can score up to a few points higher or lower than before. Scores already saved stay as they are, and Readiness and Body Battery do not change with it.",
      "Heart rate: one day above the maximum expected for your age no longer sets your maximum. It takes a second day to confirm it. Your zones and the pace targets of guided walks can come down with it, so more minutes count as moderate or vigorous. Activity scores of finished days stay as they are.",
      "Body Battery: the maximum heart rate it uses now comes from your whole day. Before, a workout done after the app was last opened could be missed, and the battery drained too fast. One day above the maximum expected for your age is left out until a second day confirms it. Days already saved stay as they are.",
      "Food: a product scanned by barcode or found by name keeps the calories on its label. Before, drinks with alcohol were saved with too few. Foods you saved earlier are not changed. The Preview app needs its new build for this.",
      "Food: a drink or other saved food that you put into a meal plan logs with its own calories. Choose it again in a plan you already have. Drinks scanned by photo or described in words are still too low. The Preview app needs its new build for this.",
      "Food: products whose label gives energy only in kJ are now found by barcode and by name.",
      "TrainingAi Preview, sleep: when last night is late from Oura, the app can ask for it instead of waiting for the daily read, and Sync now on Home does the same. New Preview build.",
      "Two devices: a change to a food, supplement or activity that you deleted somewhere else is dropped, and the app says so. Before, it stayed on screen and got stuck in Sync health. The Preview app needs its new build for this.",
      "Activities: one you log at the minute of an activity you deleted is now its own entry, so an old change can no longer overwrite it.",
      "Meal plans: a planned meal can be skipped again after you undo a skip.",
    ],
  },
  {
    version: "1.558.0",
    date: "2026-12-27",
    changes: [
      "Scores without an Oura ring: a finished day now keeps its readiness and Sleep Score. Before, the next morning's import from Apple Health or Health Connect removed them and nothing worked them out again. Days that already lost theirs stay as they are.",
      "Today's scores: health data that arrives later in the day now clears a score only when it changes something that score uses. Before, an evening import could leave the day without scores if you didn't open the app again.",
      "Sleep: a night you type in or correct for an earlier day now gets its score at once. When Oura moves a night to another day, its heart-rate variability and resting heart rate move with it.",
      "Behind the scenes: errors in the server that used to go unrecorded are now recorded, without anything you typed. A request with a broken id gets a clear answer instead of a server error, and restoring a backup now works over a newer database.",
    ],
  },
  {
    version: "1.557.0",
    date: "2026-12-26",
    changes: [
      "TrainingAi Preview, Workout: without a program you can now start an empty workout and add lifts as you go. The button is on the Workout tab, beside Create a program. New Preview build.",
      "TrainingAi Preview, Health Connect: blood oxygen and breathing rate can now come in from Health Connect. They are shown and never scored. If you already allowed Health Connect, turn the two on in its own settings. New Preview build.",
      "Workouts on the web: deleting the only exercise you had logged part way through a workout no longer loses the exercises you log after it. The phone app was not affected.",
      "Automatic programs: a planned deload week now ends by itself. Before, its workouts were not counted and the program could stay in deload.",
      "AI-planned programs: a deload now always ends after its week. Before, one workout could still be shown as a deload in the week after.",
      "AI-planned programs: moving to another phase now makes the new plan straight away. Before, a move tapped within 30 seconds of the last plan could leave no plan for that workout.",
      "Programs: after you delete your active program, every screen now agrees on which one is in use, including the screens for a program someone sent you.",
      "Workouts that arrive late: one trained offline is judged by the day you trained it and by its own program's phase, not by what is active when it arrives.",
      "Weekly check-in: a renamed lift keeps its note, and answering a check-in on one program no longer clears a lift swap you made in another.",
      "Calendar and week strip: a workout without a program no longer takes the colour of a program day with the same name. It still counts as a day trained.",
      "Behind the scenes: the server has a place to keep our own overnight heart-rate variability with each night. No score changes yet.",
    ],
  },
  {
    version: "1.556.0",
    date: "2026-12-25",
    changes: [
      "TrainingAi Preview, saving: a check-in, a program or an activity you save no longer undoes something you changed on another phone or on the web. If a program was changed in the same place elsewhere, it says so and keeps your edits. This needs the new Preview build.",
      "TrainingAi Preview, clearer controls: anything that opens a list, a date or a time has a border and an arrow, and rows that open have an arrow that turns. Small labels that carry data are larger. This needs the new Preview build.",
      "TrainingAi Preview, Light theme: Blue, Cyan and Gold are now three clearly different colours. Dark has not changed.",
      "Both apps, workouts: training phases now read Build, Intensify and Peak instead of the gym-science names. Strength trend says 3 of 30 when a program has more than 12 lifts.",
      "TrainingAi Preview, sign-in: signing in as someone else now names an unfinished workout and Trials notes that would be removed, and asks first. Signed-in devices lists only phones that can still connect.",
      "Accounts: switching an account off also removes its invite, and disconnecting the Oura ring stays disconnected even if a renewal was on its way. Deleting an account no longer gets stuck behind a save.",
      "Friends: a challenge sent twice by accident is one challenge, a team week keeps the share of someone whose account is switched off, and a Trial you switch off leaves nothing saved on the phone.",
      "TrainingAi Preview: after 14 days or more without a workout, Home offers a lighter first session. Missed reps and hard sets from before a break that long no longer lead to a suggested deload. When your sign-in runs out, the app says so and that your unsent changes are safe. New Preview build.",
      "Behind the scenes: the server is ready for workouts started without a program. The button for it comes in a later Preview build.",
      "Coach: Undo no longer writes into something you deleted since. When an Undo can never work, the button goes and the row says why. A Coach card for something you have deleted says so and offers no Apply, and a weekly check-in about a deleted injury or lift can be changed again. In Coach history, a change to something you deleted says so in place of Undo, and a check-in no longer says a lift is one step lighter once that has changed or writes over your newer choice. Undo on a program that is not the active one now changes that program only. Deactivating an account that is already off also removes its invite.",
      "TrainingAi Preview, workouts: the rest screen now asks how every set felt, not just the last one, and shows a tapped answer on that set. The floating window has the same three buttons. New Preview build.",
      "Meal plans: when the AI writes a whole day, it now knows each meal's own calories, protein, carbs and fat, so meals land closer to their targets a little more often.",
      "Behind the scenes: the server can take blood oxygen and breathing rate from Health Connect. They will be shown and not scored. The phone starts sending them in a later Preview build.",
      "TrainingAi Preview, Health and Nutrition: clearer names and charts. Training Load on the Training tab is now Weekly volume, the weight charts have labelled lines, Estimated 1RM explains its colours, each meal shows its calories once, and End of Day is now Review today. New Preview build.",
      "Sleep: heart-rate variability recorded before midnight now counts towards its night even when it arrives late from Health Connect.",
      "TrainingAi Preview, Body tab: the cards sit under clearer headings, and Steps and Water are one card each with the figure, the change and the chart. Without a ring, strap or watch, one card says what is missing. A calorie figure that is still being read again shows a small spinner. New Preview build.",
      "TrainingAi Preview, More and Nutrition: More opens on Setup, with every settings screen in one list, then Profile and Friends. Nutrition shows today's meals first, with Log food and water above them and the meal plan below. An ingredient with guessed figures now says \"estimate\". New Preview build.",
      "TrainingAi Preview, scores and walks: on Sleep, Readiness, Activity and Heart rate, tap a factor and its explanation opens under it; the weakest one is open already. The interval walk is set up on one card, with Start fixed at the bottom. New Preview build.",
      "Coach and check-in: undoing or ending an early deload keeps today's workout marked when another program's deload still covers it, and a lift you rename still shows as held in the weekly check-in. A saved meal plan keeps the \"estimate\" tag.",
      "TrainingAi Preview, Nutrition: after you log a food, the phone no longer downloads pictures it already has, so the day refreshes with far less data. The water sheet no longer says \"none yet\" when it doesn't know today's total. New Preview build.",
    ],
  },
  {
    version: "1.555.0",
    date: "2026-12-24",
    changes: [
      "TrainingAi Preview, first run: you can sign in from the first card you meet on any tab. When your phone's clock is in another timezone than your account, Home asks whether to switch. With nothing connected that measures it, Energy says so instead of showing an empty score. A running workout asks in words before Android's alert question; if you choose Not now, the rest alert and the ongoing workout notification stay off until you turn them on in Settings. This needs the new Preview build.",
      "TrainingAi Preview, clearer controls: tapping a fitness test opens a sheet that says what it is and what to have ready, and nothing counts down until you tap Start test. An inactive program has a named button, Make this my active program, inside its row. A readiness factor with no score yet says learning or no data instead of showing a short bar that looked like a low score. The movement score is called Activity everywhere, and the timed walk is Interval walk. This needs the new Preview build.",
      "TrainingAi Preview, Trials: the friends and trainer Trials become fuller screens: Compare with a friend, Friends' week, Cheers, Challenges, Training others, and A program I was sent. A friend's shared meals can be sorted. Who sees what is now always at the bottom of Friends. Your notes and settings came with them. This needs the new Preview build.",
      "TrainingAi Preview, Workout: the exercise library shows the last set of every lift you have done, and when. This needs the new Preview build and this server release.",
      "Both apps, workout weights: a lift that a hold, a sore muscle or your own choice moved now lands on the right number, and its note says what moved it: Heavier, as you asked; Lighter, as you asked; or Held, last session felt heavy. When soreness clears, the lift comes back through the same checks as any other, so it can be a little lighter than before and never heavier. A suggested cut in kilograms rounds down to the next plate, never under the empty bar.",
      "Lifts in pounds: the target, the note and the percentage on a set now agree with each other, also after you switch a lift between kilograms and pounds part way through.",
      "Check-ins: only the evening scales you tap are saved as your answers, so an untouched one is no longer stored as if you had chosen it. The morning check-in saves straight away, without waiting for the server. Parts of this need the new Preview build.",
      "TrainingAi Preview: a form you only looked at no longer puts old values back over newer ones later, and a second tap on a workout button no longer logs or finishes something twice. This needs the new Preview build.",
      "Coach: it can put two muscles or two lifts on one chart. The program builder's chat changes only the days you ask about, and long chats keep working.",
      "Both apps, smaller things: the readiness insight no longer names something that was not measured, session lengths and sleep are written one way, headings that open show an arrow, and a weigh-in waiting because its date is ahead says why.",
      "Behind the scenes: the server is ready for check-in, program and activity saves that write only what you changed. Nothing you see changes yet; the phone's half comes in a later build.",
    ],
  },
  {
    version: "1.554.0",
    date: "2026-12-23",
    changes: [
      "TrainingAi Preview: you can connect your own AI assistant. In More, Data & Sync, Add an assistant makes a key that lets it read your history and never change anything. You choose what it can read (body, training, cardio, sleep and recovery, food, injuries), see when it last read, and can switch a key off at any time. The key is shown once, so copy it before you close the screen. This needs the new Preview build and this server release.",
      "Friends: your friend code is now eight characters, and any code you shared before no longer works. Friends you already have stay. Accounts made with an email and password now have a code too.",
      "TrainingAi Preview, Friends: a Waiting for you card shows friend requests, trainer requests and challenge invites in one place, and says what each one gives away before you accept. A friend's profile shows their week. Manage Friends can make you a new code. Streak on This week is now the streak running today, not the best one. This needs the new Preview build.",
      "TrainingAi Preview, Workout: a search button opens the exercise library, and each lift there shows its last set when the phone has it. This needs the new Preview build.",
      "TrainingAi Preview, Trials: 58 small Trials become 19 fuller screens, among them Main lifts, Bed and wake times, Meals and timing, Runs, and Weight and shape, where you can now also add a tape measurement. Your notes and settings came with them, and searching for an old name finds the new screen. Movement balance and the program sheet moved into the app itself. This needs the new Preview build.",
      "TrainingAi Preview: Rep check now counts a squat or a bench press from the top, so the first rep is no longer missed. This needs the new Preview build.",
      "Both apps, workouts: a cut in weight is rounded down to the next plate, so it always shows, and its note says what you see. A sore muscle no longer lowers the lifts that don't train it. A bodyweight lift you swap in gets its own reps and rest. An abs injury now also leaves out lifts that work your core, such as squats and farmer's walks.",
      "Both apps, scores: Readiness and Body Battery no longer treat a day with missing data as a normal one, and run targets use the same maximum heart rate as your zones.",
      "Coach: it says a sentence before a chart, shows what it is reading while it works, and an injury you log now filters your exercises. A chat keeps to a sensible length. Each account has a daily limit on AI requests, far above normal use.",
      "Both apps: uploads no longer change or drop what you sent without saying so. A late weigh-in stays on its own day, two activities that start in the same minute no longer overwrite each other, and a strap's heart rate that arrives late is kept. The messages need the new Preview build.",
      "Behind the scenes: switching an account off ends its sign-ins and assistant keys for good, health figures behind achievements stay private from friends, and trained means the same thing everywhere it is counted. Nothing else you see changes.",
      "Lifts in pounds: a set is now judged against the weight the phone showed you, not the kilogram plan behind it, so doing exactly what the screen says no longer pushes the plan up by itself. An estimated max in pounds can read a little lower, usually 1 to 4% from 50 lb up and more on very light lifts. Nothing already saved changes. This needs the new Preview build.",
      "Both apps: a few smaller fixes. When a sore or injured area holds a main lift back, the lifts that follow it get their own weight back once the hold ends. A lift you swap in is judged against its own rep record. When you correct an injury note with the Coach, its card shows the old note and the new one. Calories by meal no longer lands on another meal with the same name. Parts of this need the new Preview build.",
    ],
  },
  {
    version: "1.553.0",
    date: "2026-12-22",
    changes: [
      "TrainingAi Preview: you can remove a friend again. In More, Friends, Manage, the Remove and Challenge buttons were pushed off the edge of the row on the phone. They fit now, and Remove asks first. Deleting a vial's history had the same problem. Four other places that told you to do something you couldn't do from there now have a button that works, or the right words. This needs the new Preview build.",
      "TrainingAi Preview: a refused activity save now says why under the distance box, with the longest distance that fits the time. A fast treadmill run with a typed distance saves now: when the step count worked out from the distance can't be right, it is left out of the save. This needs the new Preview build.",
      "TrainingAi Preview: the Trials screen is grouped. Seven groups start closed, with search and an On filter. An open group shows short rows, and a tap opens the full card. Trials added from now on carry a New tag until you open them, and the row in More shows how many are on. This needs the new Preview build.",
      "TrainingAi Preview: Rep check has its result screen. The bar's height over the whole clip, a button for each rep, and the times and path of the rep you tap, each compared with your best rep in the clip and never with a standard. Keep the numbers saves only the numbers, for 14 days. It can still miss the first rep of a lift that starts at the top, like a squat or a bench press. This needs the new Preview build.",
      "TrainingAi Preview: the app starts faster and redraws less during a workout. Trial screens load when you open them, one tap no longer redraws the whole workout screen, and the app is about 1.3 MB lighter. This needs the new Preview build.",
      "TrainingAi Preview: when the server is struggling, automatic uploads wait longer between tries instead of trying every minute. Anything you start yourself, like Sync now or a save, still goes at once. This needs the new Preview build and this server release.",
      "TrainingAi Preview, sign-in: the app's data is no longer part of Android backups. Signing in as someone else warns you before it removes the first account's unsent changes. Change password is hidden for an account that has no password. A stray sign-in link no longer cancels a sign-in in progress, and every sign-out ends that sign-in on the server too. Text still waiting to save when an account is wiped is dropped, not written back. This needs the new Preview build and this server release.",
      "Friends and trainers: a declined friend request can't be sent again for 14 days, and removing a request you were sent counts as declining it. A trainer's notes about you leave their phone when either of you ends the link or your account is deleted. Names need at least one visible character. The notes part needs the new Preview build.",
      "Both apps: past days in the weekly nutrition bars now match each day's card. They could differ by about half a calorie for each part portion. Your calorie budget and the readiness fuel input read the same totals, so they can move by a calorie or two.",
      "Both apps: the first heart-rate read of the day is faster, which is what Home waits for on its first open. Your zones and scores are worked out exactly as before.",
      "Behind the scenes: sign-up allows three tries an hour, and someone who only knows your email can no longer lock you out of your own account from one place. Sync answers now tell the phone and any proxy not to store them. Nothing else you see changes.",
    ],
  },
  {
    version: "1.552.0",
    date: "2026-12-21",
    changes: [
      "Friends and trainers: a trainer request now gets the same answer whether or not the person has an account, as friend requests already do, so a request can't be used to check who uses the app. A deactivated friend no longer appears in your feed, leaderboard, challenges, team weeks or meal library, and comes back if they return. The TrainingAi Preview trainer screen needs the new Preview build to show the new message.",
      "Behind the scenes: more fixes from the daily security review. Every server read now tells the phone and any proxy not to store its answer, checked in one place, and an ex-trainer's name, old reactions after re-friending and the cheer button each show only what the current relationship allows. Nothing else you see changes.",
    ],
  },
  {
    version: "1.551.0",
    date: "2026-12-20",
    changes: [
      "TrainingAi Preview: the Shoe mileage Trial has a Delete my shoes action, and removing a Trial's last saved item now also removes the hidden backup copy the phone kept of it. This needs the new Preview build.",
      "Behind the scenes: fixes from the daily security review. Every server read now tells the phone and any proxy never to store its answer, five admin screens have a rate limit, admin exercise images must use secure links, and the release build checks which parts of the app other apps can open before it is signed. Nothing else you see changes.",
    ],
  },
  {
    version: "1.550.0",
    date: "2026-12-19",
    changes: [
      "TrainingAi Preview: a new Rep check Trial. Pick a video of one set and the phone counts the reps and sets each one beside your best rep in the clip. The video is read on the phone, never sent anywhere and not kept. The full result screen comes after your choice on the layout. This needs the new Preview build.",
      "TrainingAi Preview: six new Trials, each off until you switch it on: weekly time and climb, shoe mileage, chasing the same trophy, crew totals, other nutrients by day, and calories by meal slot. This needs the new Preview build and this server release.",
      "TrainingAi Preview: the workout Ready card and details sheet show plates in the lift's own unit, using the Plate loader's maths, and say when a weight can't be made exactly. A superset badge now names the lift it is paired with. This needs the new Preview build.",
      "TrainingAi Preview: Trials tidy-up. Two trainer Trials forget the list of programs you were sent when switched off, typing a Trial note no longer redraws the More tab on every key, and every Trial shows the same card when a read fails. This needs the new Preview build.",
      "Behind the scenes: fixes from the daily security review. The app deletes only its own copies of a picked video or photo, map tiles are cleared when a different account signs in, and exercise names from the admin screen are cleaned before they reach the Coach. Nothing you see changes.",
    ],
  },
  {
    version: "1.549.0",
    date: "2026-12-18",
    changes: [
      "TrainingAi Preview: the groundwork for checking your reps from a short video. The phone can now read a clip of one set on its own, find your body points and work out each rep's phases, bar path and speed against your best rep in the clip. Nothing is sent anywhere and the video is not kept. The screen to use it comes in a later release. This needs the new Preview build.",
      "TrainingAi Preview: Google's libraries in the app no longer send usage statistics (the pose library and the barcode scanner's library both carried them). Nothing you see changes. This needs the new Preview build.",
      "TrainingAi Preview: the Sleep strip Trial leaves out a sleep that starts between midday and 6 pm and says so, instead of drawing it as a thin sliver. This needs the new Preview build and this server release.",
      "Both apps: the Coach sends less with each reply. Results it read in earlier turns are sent as a short note instead of in full, so a long chat costs less; it reads again when it needs an older figure. Nothing you see changes.",
      "Behind the scenes: fixes from the daily security review. Exercise muscle and equipment names are checked and cleaned wherever they are saved and wherever they reach the Coach or the program builder, and one more read refuses a repeated setting. Nothing else you see changes.",
    ],
  },
  {
    version: "1.548.0",
    date: "2026-12-17",
    changes: [
      "TrainingAi Preview: more Trials, each off until you switch it on. For health and training: wear and gaps, where your steps came from, resting heart rate from three readings, a step calendar, when the night breaks, zone anchors explained, zones by kind of day, other cardio by type, water and the scale, who recorded what, a sleep strip of the last four weeks, feel against score, body chapters, and mornings after a tag. This needs the new Preview build and this server release.",
      "TrainingAi Preview: more Trials for friends and trainers. Since you last looked lists what your friends did since your last visit, Team week catch-up and result follow a shared weekly target, Week fit shows how a program you were sent fits your week, and Friends' meals by protein sorts a friend's shared meals. For trainers: your own notes on each person you train (kept on this phone only), sending one program to several people with a result for each, and what you have changed in a program since you sent it. This needs the new Preview build and this server release.",
      "TrainingAi Preview: sharing a finished workout now lists the lifts, a record share carries the weight and reps, and sharing your friend code says where to enter it. This needs the new Preview build.",
      "TrainingAi Preview: Trials are sturdier. A save that fails now says so, a friend's or trainee's figures are not shown from memory when you come back to a screen, nor is a friend's profile, every refusal in Before you send says the whole send would be refused, the step calendar no longer shows one day too many, and a day with 0 steps counts the same way on every steps screen. This needs the new Preview build.",
      "Behind the scenes: fixes from the daily security review. Trials routes refuse a repeated query setting, a damaged saved copy is removed with its original, trainer notes are never deleted because of a list that may be out of date, and build-time dependency advisories are cleared. Nothing else you see changes.",
    ],
  },
  {
    version: "1.547.0",
    date: "2026-12-16",
    changes: [
      "TrainingAi Preview: more Trials, each off until you switch it on. Late sessions and sleep, before your records, meals around training, a pre-session checklist, how long each session runs, a run pace planner, weekly targets with an optional reminder, notes and tags on days, bedtime for tomorrow, a deload preview, foods for the gap, what you ate before your sessions, and a program sheet you can share. This needs the new Preview build and this server release.",
      "TrainingAi Preview: more Trials for friends and trainers. A challenge sizer shows your recent weeks beside each friend's week so far before you set a team target, Friends' numbers for tonight's lifts sets your best estimate beside each friend's on the same exercise, Programs I have sent lists what you sent each trainee and whether it is on, and What's new in the program I was sent says which exercises you already do and which are new. Exercises are matched by the exercise itself, never by its name. This needs the new Preview build and this server release.",
      "TrainingAi Preview: three more Trials for trainers and friends. Before you send lists what sending a program to a trainee would drop or change, Trainee pipeline shows how far each person you train has got (and requests waiting on you), and Who sees what lists, in plain words, what your friends and trainers can see of yours, including the numbers behind your achievements. Nothing is sent from any of them. This needs the new Preview build and this server release.",
      "TrainingAi Preview: Trials are sturdier. A saved value the phone cannot read is no longer shown as empty or overwritten, a damaged value is kept as a copy before anything replaces it, and a Trial whose switch cannot be read says so with a Retry button. Trials now use the same date and time formats, the same words for too little data and for a failed save, and TalkBack reads each row as one stop. Program follow-through counts from your first session, and records are matched to exercises by id. This needs the new Preview build.",
      "TrainingAi Preview: food logging redraws less while you type and log. This needs the new Preview build.",
      "Both apps: leaving the Coach in the middle of a reply always stops the model, so a reply you never read is not paid for.",
      "Behind the scenes: fixes from the daily security review. Other accounts' ids and private health details are kept off shared surfaces, a friend's lifts carry only the shared exercise id (never the id of an exercise they added themselves), and build-time dependency advisories are cleared. Nothing else you see changes.",
    ],
  },
  {
    version: "1.546.0",
    date: "2026-12-16",
    changes: [
      "TrainingAi Preview: more Trials, each off until you switch it on. Best efforts, a recomp lens that sets your weight against your measurements, together days with a friend, training days against rest days, volume records, data coverage (how many days each Trial has to work with), eating window, where your session time goes, run pacing, reps lost across sets, a big-three total with DOTS points, where your protein comes from, same-route repeats, weigh-in rhythm, weekly run mileage, lift targets, a warm-up ladder, a cheer queue for friends' records and workouts you have not cheered (Cheer all asks first and sends one at a time), friends' next milestones, and the programs a trainer sent you with whether each is active. Anything you type in a Trial, such as a target or a ladder, is kept when you switch it off. This needs the new Preview build and this server release.",
      "TrainingAi Preview: the Trials hub says which Trials are on and what switching one off clears, and the workout log, Home, the Health tab and food logging redraw less, so scrolling the weight wheel, typing in food search, swiping Health and opening Body feel quicker. Trials that read the same data share one read, and Protein by meal reads the food the phone already holds. A second quick tap on the wheel or counter is no longer ignored while a set saves, and a set you have just logged keeps its values while it saves. This needs the new Preview build.",
      "Both apps: deleting a saved meal now leaves a marker instead of removing it outright, so a phone that has not synced yet cannot bring it back; a meal plan that used it no longer shows it as one of your meals. This release adds one column to the saved meals table (nothing is changed or deleted).",
      "TrainingAi Preview: a discarded or deleted workout stays gone after a restore, Retry on an older program save no longer switches it back on, and a recording left open for hours is offered to save or discard. This needs the new Preview build.",
      "Behind the scenes: fixes from the daily security review. A friend request answers the same whether or not the account exists, your own text is cleaned before it reaches five more model prompts, and build-time dependency advisories are cleared. Nothing else you see changes.",
    ],
  },
  {
    version: "1.545.0",
    date: "2026-12-15",
    changes: [
      "TrainingAi Preview: six more Trials, each off until you switch it on: rep-range records and time since each lift's record, sleep debt (a running total against a sleep need you set, with a pause), weekday versus weekend, a 30-day supplement grid, and a deload look-back that sets lifts, resting heart rate and HRV before each deload beside after it. This needs the new Preview build and this server release.",
      "TrainingAi Preview: three more Trials: readiness and lifts (how strong your sessions ran on each readiness band), when you train best (morning, midday or evening, and by weekday), and last meal to bedtime (the gap beside that night's sleep). Every group shows how many days it rests on and says when there are too few. This needs the new Preview build and this server release.",
      "TrainingAi Preview: Team week, in Trials: a shared weekly target with friends, counting everyone's finished workouts toward one total. The sheet says that in a team of two each of you can work out the other's share. This needs the new Preview build and this server release, which adds two columns to the challenge tables (nothing is changed or deleted).",
      "TrainingAi Preview: saving is sturdier. One change the phone cannot read no longer stops the rest from uploading, a refused weight, check-in or rest day stays in Sync health instead of disappearing, an older change set aside (food, health, home, workouts, programs and injuries) never overwrites a newer one when you tap Retry, and a store that finds a record it cannot read keeps a copy and opens without it. Scale and strap readings are kept when the first read of their queue fails. This needs the new Preview build.",
      "TrainingAi Preview: Trials notes are saved as you type, signing out lists an unfinished workout's sets and your Trials notes, and an edit the server kept a newer copy of now says so in Sync health instead of quietly changing back. This needs the new Preview build.",
      "Behind the scenes: fixes from the daily security review. The admin rewrite routes and the sleep read never answer in a way that can be cached, a friend request is checked before it is looked up and gives one answer whether or not the account exists, and the query log the owner's reports read shows only the owner's own queries. Nothing else you see changes.",
    ],
  },
  {
    version: "1.544.0",
    date: "2026-12-14",
    changes: [
      "TrainingAi Preview: more Trials, each off until you switch it on: a plate loader with a table of percent of a one-rep max, sleep regularity, protein by meal, streaks beyond lifting (protein, sleep and steps, with missed days allowed), race times and paces, and a weekly reality check that sets last week's weight trend and logged intake beside the week before. This needs the new Preview build and this server release.",
      "TrainingAi Preview: friends can cheer each other's records and workouts, and start a 7-day challenge with up to three friends (sessions or volume, scored from finished workouts on the server). The creator can cancel a challenge, and anyone can hold up to ten unanswered invites at once. Declining, leaving and rematching ask first. This needs the new Preview build and this server release, which adds tables for reactions and challenges (nothing is changed or deleted).",
      "TrainingAi Preview: Trials read clearly with TalkBack. The Keep and Drop buttons say which trial they belong to, figures have their units, plain words replace terms such as median, and a failed read says so instead of showing nothing. Self-experiment End, Clear and Restart ask first. This needs the new Preview build.",
      "TrainingAi Preview: the app does less work. Nutrition opens with one read instead of one per saved day, Home saves its views in one go, start-up skips a database step it did not need, and Home, the workout log and the tabs stop redrawing for data they do not show. The exercise library draws only the rows on screen. This needs the new Preview build.",
      "TrainingAi Preview: a negative T-score or Z-score can be typed with a new ± key, and the ring scan is stopped only once the phone has started it. This needs the new Preview build.",
      "Both apps: the meal-plan allergy filter catches oats, oatcakes, wheat-based sauces and more wheat and soy words, and keeps foods such as dry ginger ale that only look like an allergy word (this release adds words to the allergy lists in the database; nothing is changed or deleted).",
      "Both apps: removing a friend now removes every link between you, and two people asking each other at the same moment become friends once. A deleted workout log no longer feeds a baseline, a set sent twice counts once in your totals, and a workout session is counted once when its first sets arrive together.",
      "Behind the scenes: fixes from the daily security review. Every write in the friends, challenges and set-logging code checks the owner, friends' answers are never cached, hidden characters are removed from names, and the stored one-rep-max rewrite only ever writes your own records and says plainly when it stops. Nothing else you see changes.",
    ],
  },
  {
    version: "1.543.0",
    date: "2026-12-13",
    changes: [
      "TrainingAi Preview: Your month, in Trials, can show any past month: its volume, sessions and sleep, and how many exercises got a new best that month. Behaviour insights and self-experiments, also in Trials, now use your check-in answers, supplements taken and daily scores from the last 90 days, and when that read fails they say so with a Retry button instead of saying there are not enough days. Switching a Trial off removes every month it saved on the phone. This needs the new Preview build and this server release.",
      "Both apps: the meal-plan allergy filter catches more of the foods an allergy covers (this release adds words to the allergy lists in the database; nothing is changed or deleted), and it no longer drops foods that only contain an allergy word, such as peanut butter for a dairy allergy or rice noodles for a gluten allergy.",
      "Behind the scenes: from the daily security review, display names are saved as one clean line, and a style a trainer sends you is named with their name cleaned the same way. Nothing else you see changes.",
    ],
  },
  {
    version: "1.542.0",
    date: "2026-12-13",
    changes: [
      "TrainingAi Preview: four more Trials for following friends' progress, each off until you switch it on: Friends' week (who trained most, records this week, current streaks and your own place), Streak watch (each friend's current streak and when they last trained), Collection side by side (what you and a friend have unlocked), and Lift compare (the lifts you both log, with each person's best estimate and its date). Lift compare shows a friend's lifts only while you are friends, and nothing about a friend is saved on your phone. This needs the new Preview build and this server release.",
      "Both apps: the friends leaderboard counts each friend's current streak the way their own Home does, with their own rest days allowed, and the day they last trained.",
      "Both apps: AI features are better protected from text written by someone else. Names typed by a trainer, a food database or a person are cleaned before they reach the Coach or a plan, the Coach treats what its tools return as data and never as instructions, and a meal plan drops any food the model adds that matches one of your allergies or the foods you avoid. Web Coach replies no longer load pictures. A trainer's program with a muscle the app does not know is still sent, without that muscle.",
      "Behind the scenes: more fixes from the daily security review. Every remaining database write checks the owner in the write itself, and a write that finds nothing undoes the rest of its change and says so; a program save is not blocked by a workout deleted at the same moment. Nothing you see changes.",
    ],
  },
  {
    version: "1.541.0",
    date: "2026-12-12",
    changes: [
      "TrainingAi Preview: a Trials section, at More → Trials, holds features to try before they join the app. Each one is off until you switch it on, and nothing else changes until you do: movement balance, friends' PR wall, tape measurements, behaviour insights (what your logged habits go with the next morning, with how many days each is based on), two-week self-experiments, strength levels per lift, and your month in a few figures with a Share button. This needs the new Preview build.",
      "TrainingAi Preview: training others, in Trials. Ask a friend by email or friend code to be your trainee, build a program for them from one of yours and send it (it arrives in their account switched off), and see the programs a trainer sent you, with Make active and Undo. Either of you can end it at any time. This needs the new Preview build and this server release, which adds two database tables (nothing is changed or deleted).",
      "TrainingAi Preview: a friend's meal library. In Nutrition settings you can let friends see and copy your saved meals; it is off unless you turn it on. A friend who shares shows a Meals row on their profile, and you can copy their meals into yours one at a time or all at once, which skips the ones you already have. This needs the new Preview build.",
      "TrainingAi Preview: finishing a baseline now gets its first AI plan from the phone app too, as it did on the web.",
      "TrainingAi Preview: the keyboard no longer covers the box you are typing in on Android, \"1 points\" reads \"1 point\", and End of Day works on a past day. Nutrition's Retry works again, a session's last-done date counts its latest workout, DEXA figures take a comma, and Data & Sync says what failed without connection details. This needs the new Preview build.",
      "Both apps: the Coach's lift change card shows Undo on the applied line and does not offer a change that would do nothing, and a run shows one heart-rate range.",
      "TrainingAi Preview: the rest-day widget's Train instead opens Home and asks before switching the day. This needs the new Preview build.",
      "Behind the scenes: fixes from the daily security review. Write routes have per-minute limits, a check makes sure every route asks who is signed in, several writes check the owner in the write itself, the Capacitor library is updated, map tiles stay out of the phone's backup, and the phone keeps one device id when you sign out and back in. Nothing else you see changes.",
    ],
  },
  {
    version: "1.540.0",
    date: "2026-12-12",
    changes: [
      "Both apps: when a read behind a figure fails for a moment, the server no longer stores or shows a number built on it as true. Readiness, sleep, Body Battery, the AI plan, the walking plan, today's run, achievements, the goal recommendation and the Nutrition budget now name what they could not read and store nothing from it; the next clean read stores what it always did. Nothing changes on a normal day.",
      "TrainingAi Preview: a figure the server could not read in full no longer replaces the good one on screen. Nutrition, Health, Body Battery, readiness, Activity and the home-screen widget keep the last good copy for up to half an hour and read again, health alerts wait for a full answer, and the evening check-in no longer starts from a partial Body Battery. This needs the new Preview build and this server release.",
      "Both apps: a workout set or finish that could not read the session's phase is no longer stored under the wrong phase. The phone keeps it and sends it again, and a set that reaches the server after its workout was finished still counts towards a baseline that was missing it. TrainingAi Preview's Start also uses the weights the workout preview showed when the server could not read the starting estimates.",
      "Both apps: a meal plan is not made from a calorie budget the server could not read in full; it asks you to try again. The daily digest leaves the budget out in that case.",
      "TrainingAi Preview: Data & Sync and the device cards say what failed. Last synced shows when a run finished with nothing left waiting, restore, import and export each say why they stopped, and the Health Connect card says what it left out as copies and what waits on a permission. This needs the new Preview build.",
      "TrainingAi Preview: figures are written one way. Calories have a thousands comma, meal and reminder times read 7:30 am, and temperatures, weights and heart figures share one format; the target weight shows one decimal. This needs the new Preview build.",
      "TrainingAi Preview: number fields open the number keyboard on Android, and small fixes on Your Year, the Cardio plan, Clinical (DEXA and RMR), Collection and the Coach's text box. This needs the new Preview build.",
      "TrainingAi Preview: old saved copies of dated screens are removed from the phone once the new one is shown, and Log Food's photo and draft handling is safer when a sheet is closed and reopened. This needs the new Preview build.",
      "Both apps: the Coach asks Google once, not three times, when the AI balance is spent, ends a reply cleanly if the connection drops mid-reply, and does not ask twice when Google stops a reply for safety. Its food tools say when they could not read the day instead of giving a low figure, and a chart's title or series name may name only what the chart shows.",
      "Behind the scenes: the AI call log records whether each call succeeded, failed or was stopped (a database change that adds one column and fills it in for earlier calls; nothing is deleted), and a read that fails is reported once a day so it can be fixed. Many tests run more reliably. Nothing else you see changes.",
      "TrainingAi Preview: Profile details loads about a twentieth of what it did. It now fetches the latest value of each metric, not a year of body rows. This needs the new Preview build and this server release; until both are in place the Profile shows only the last week of readings.",
      "TrainingAi Preview: one active injury per body area. In the injury sheet, logging, renaming or reopening an injury into an area that already has an active one is refused, with a notice above Save that says which injury is in the way. Undoing a Coach's \"recovered\" is refused the same way when a newer injury holds that area. This needs the new Preview build.",
      "TrainingAi Preview: Log Food and the builder screens clean up after themselves. A barcode answer or a photo that finishes saving after you closed Log Food no longer logs anything, leaves a draft behind or starts an analysis. A recipe, meal plan or exercise request that had not been sent when you closed the sheet is not sent, and a late meal plan or recipe answer is dropped. A program you already asked for is still kept in your draft. This needs the new Preview build.",
      "TrainingAi Preview: pull to refresh re-reads what the screen shows, and after time offline your changes upload with one refresh at the end, not one per change. Signing out during an upload no longer reads the old account again. This needs the new Preview build.",
      "TrainingAi Preview: coming back to the app sends fewer requests. The accent colour, the ring's connection and battery, and the version check are no longer re-read on every return, and the weather no longer takes a location fix while its forecast is fresh. After travelling, the weather can show the old place until its forecast is 30 minutes old. This needs the new Preview build.",
      "TrainingAi Preview: the More tab does less work. Trophy pins are not re-read on every open, the Collection cats are drawn from one parsed copy each, and the Oura screen shows your saved status at once; its Connect and Disconnect buttons wait a moment for the server's answer. This needs the new Preview build.",
      "TrainingAi Preview: a large data export is no longer cut off after two minutes while it is still arriving, the exported file is removed from the phone at the next launch or sign-out, and Restore from cloud saves its place less often. This needs the new Preview build.",
      "Both apps: when a request to the model is cut off part-way, the server stops the model call and logs it as stopped, not as a failure. That happens when you leave the Coach mid-reply, or when the connection drops or times out during a food scan, a meal plan or a program request. A request that reaches the server whole still runs to its end.",
      "Both apps: the Coach's trend series reports a failed calorie-estimate read as an error where it used to read as a low figure, and its text about days with data is correct.",
      "Both apps: the Coach reads recovery data 90 days at a time. Asked about a longer span, it says so and asks for a shorter range.",
      "Behind the scenes: the Coach is sent only the tools and prompt sections its current task can use, and its tools add up totals in the database. Reading achievements no longer loads every set you have logged. Nothing you see changes.",
    ],
  },
  {
    version: "1.539.0",
    date: "2026-12-10",
    changes: [
      "TrainingAi Preview: logging food is quicker and cheaper. A logged food uploads in one request (a saved meal of eight went from 18 round trips to 2), only the screens you are looking at are re-read, and a second food logged straight after the first no longer shows a false offline banner. This needs the new Preview build.",
      "TrainingAi Preview: Log Food is safer and faster to use. A second tap can no longer log a food twice, the Recent list comes from the phone so it is there at breakfast and offline, a barcode you have not saved is looked up in two places at once, and search results stay on screen while you keep typing. This needs the new Preview build.",
      "TrainingAi Preview: water logged from the water sheet can be undone. This needs the new Preview build and this server release.",
      "TrainingAi Preview: workouts respond sooner. A logged set shows at once, the weight wheel and the workout screens no longer build what they do not show, the start-up reads your workout first, and the exercise catalogue downloads only what it needs. This needs the new Preview build.",
      "TrainingAi Preview: Home, Health and Nutrition do less work. They no longer redraw for changes they do not show, and the Nutrition day draws the phone's own data at once while the server's cards fill in place. This needs the new Preview build.",
      "TrainingAi Preview: the Health tabs explain themselves. The body map has a colour key, empty charts say why they are empty, units and captions on the lower Health and Nutrition cards are correct, the end of the Body panel says only what the data supports, the two top muscle-volume bands are different colours in the dark theme, and the Training and Progress panels show a trained session as trained. This needs the new Preview build.",
      "TrainingAi Preview: TalkBack reads more. Pickers speak their value, charts no longer read out every point, and errors, saved sets and Coach replies are announced. This needs the new Preview build.",
      "TrainingAi Preview: clearer words when something goes wrong. Sign-in and storage problems are said plainly, signed-out cards offer Sign in, and small faults in the flows behind a tap and on first run are fixed. This needs the new Preview build.",
      "TrainingAi Preview: the Coach behaves better in a conversation. Retry keeps a change you already applied, an Apply that landed but lost its answer is recognised, opening a past chat no longer loses the current one, a reply can be copied, an empty reply says so, and typing no longer redraws the whole conversation. This needs the new Preview build.",
      "Both apps: a chart the Coach draws shows only figures the server can trace to what the Coach actually read. A chart is one field of one result under that result's own dates, the line under it says where the numbers came from, and a chart that fails the check is not drawn.",
      "Both apps: the Coach can read averages and totals by day, week or month, such as average weight per week, training volume per week, steps, and calories eaten against burned, so it no longer has to work those out itself. The figures match the app's own screens.",
      "Both apps: the Coach's change card compares every field before you confirm, a repeated injury is refused instead of recorded twice, undoing an injury change keeps a note it did not touch, and two injury changes made at the same moment can no longer overwrite each other.",
      "Both apps: an injury's body area is matched the same way everywhere. An area saved with a stray space or capital now filters exercises as it should, in the program builders, the swap lists and the weekly check-in, and saving an injury for an area that already has one updates it instead of adding a second.",
      "Behind the scenes: a Coach turn uploads only the messages the server does not have, and a lift's Too heavy, Too light and More reps buttons take one step instead of two. Nothing else you see changes.",
    ],
  },
  {
    version: "1.538.0",
    date: "2026-12-09",
    changes: [
      "TrainingAi Preview: decimals can be typed. Servings in Log Food take 0.5 or 1,5 and show exactly what you type, weight and body fat accept a comma, and no number box reads NaN. A figure with a thousands comma, such as 1,500, is refused rather than guessed. A bad amount shows one plain sentence in the sheet you are in. This needs the new Preview build.",
      "TrainingAi Preview: when a save fails, the screen says so. Weather settings, Show section on Home and the guided walk's notes used to fail silently. This needs the new Preview build.",
      "TrainingAi Preview: small fixes on Home and Health. Tapping Resting HR opens a screen that shows it, a day that is still loading shows dashes instead of No score, the readiness question says above or below your usual, empty Collection rungs are readable, the heart-rate card says Repeated max, and the week and year reviews write a lift's 1RM one way. This needs the new Preview build.",
      "TrainingAi Preview: small fixes on the training screens. Last time's sets read on one line as 68 kg × 8, 8, 7, making a program active can be undone, the Zone minutes chart has a key and real dates, activity times read 12:00 pm, the workout's confirm sheets ask their question once, and the rest ring's hint is readable. This needs the new Preview build.",
      "TrainingAi Preview: small fixes on profile, devices and admin. No blank gaps on Profile details or Devices, Saved shows in the header without moving the fields, goal names read Lose weight and Build muscle, Member since shows the year, the Oura row says Open Oura to sync, the Admin Console's tabs fit, and Nutrition shows a retry if its saved records cannot be opened. This needs the new Preview build.",
      "TrainingAi Preview: the light theme is readable. Card headings, sleep stage colours, off switches, selected tabs and small grey labels reach proper contrast. The dark theme is unchanged, except that the sleep stage key is now grey text with a coloured dot, which fixes a Deep label that was hard to read. This needs the new Preview build.",
      "TrainingAi Preview: less work in the background. The app no longer wakes every minute when nothing is waiting to upload, a draft saves when you pause typing instead of on every key, and the Workout tab loads in one round. A draft you cleared stays cleared. This needs the new Preview build.",
      "TrainingAi Preview: the phone and the server now use one copy of several helpers. Home says 25d ago for a session last done weeks back, the activity Time tile reads 45m, a bedtime in the hour the clocks skip is accepted, a sign-in problem no longer sets an activity aside, and Data & Sync says if the strap had heart-rate samples refused. This needs the new Preview build.",
      "Both apps: a personal record reads 98 kg est. 1RM everywhere, with the space.",
      "Both apps: height, water goal and your own calorie target accept a decimal and save it rounded, and a date of birth or timezone that cannot be right is refused.",
      "Health trends: the morning no longer shows a false drop, protein and the weight-gain goal are compared the right way, resting heart rate is coloured correctly, and the HRV baseline is the one the HRV card uses.",
      "Both apps: the Coach can move an exercise into a slot that is taken, and a program save that left out its sessions is refused instead of removing them.",
      "Behind the scenes: Health trends and the day screen ask the database for less and return exactly the same figures, a supplement dose is confirmed with one small read, and the Admin Console's Users tab counts only pending signups. Nothing else you see changes.",
    ],
  },
  {
    version: "1.537.0",
    date: "2026-12-05",
    changes: [
      "Both apps: the AI plan can no longer skip a phase. It moves only to the next one, a deload the AI writes uses real deload weights instead of your working weights, and a plan made just before a phase's time ran out is refreshed in the next training week. If the AI is unavailable, the fallback plan respects the phase limits too. None of your past plans would have come out differently.",
      "Both apps: readiness is not shown from a night that is more than a day old. If the ring has not synced for two nights, the score shows a dash with No recent night to score from, and no early deload is suggested from stale data.",
      "TrainingAi Preview: activities leave pauses out. Km splits, the pace chart and zone minutes no longer count time spent paused, a long GPS gap no longer makes an impossible split, and the guided walk says Stopped when you stand still. This needs the new Preview build.",
      "TrainingAi Preview: Home only shows a sleep rating you gave, and shows it even before you log energy. The Coach no longer reads an untouched morning scale as your answer. This needs the new Preview build.",
      "Both apps: one overnight HRV number. The weekly digest, the Coach and the sleep screen now show the same HRV as the HRV card, and Oura's own average is labelled as Oura's where it appears.",
      "TrainingAi Preview: the plan screens say what the plan actually did. A recap reason agrees with the weight, a row's note no longer contradicts its arrow, You met every criterion appears only when each was checked and held, a waiting plan that will drive your weights shows its notes, and the plan card's header reads week 3 of 4, the same count as plan progress. This needs the new Preview build.",
      "TrainingAi Preview: plan progress keeps a pounds lift in pounds, rounds the recap the same way as the plan, counts a phase's first week correctly, and follows the right session type for a lift you do in two. The Estimated 1RM card shows pounds lifts in lb, and an exercise's history chart says when its latest session was a deload and is not plotted. This needs the new Preview build.",
      "TrainingAi Preview: Preview no longer closes when the Sleep screen opens at the largest system text size, the activity start screens no longer let the title field cover the Start button, and text fields across the app no longer collapse over what is below them. This needs the new Preview build.",
      "TrainingAi Preview: a no connection notice clears by itself once the phone is back online, on Data & Sync and on every screen that shows one. This needs the new Preview build.",
      "Both apps: a food scanned from Open Food Facts is saved per serving only when the serving's grams are known, otherwise per 100 g, so calories and the serving match. Answering a plan meal twice no longer errors, and a bad scan image gives a clear error.",
      "Health trends: recovery is compared on the current readiness scale, energy balance skips days you did not finish logging, bodyweight sessions such as pull-ups show their real volume on the phone, and the HRV chart compares each night with the device it came from.",
      "Behind the scenes: date windows count in local days rather than 24-hour steps, which matters only in places with daylight saving, and a test that could fail at random now runs on its own. Nothing you see changes.",
      "Both apps: a supplement's reminder stays inside its own dates. A course that has stopped, or has not started yet, no longer sends Don't forget to log. In Preview this needs the new build.",
      "Both apps: the running plan takes its max heart rate from your newest full Cooper test, a Cooper test you ended early no longer lowers your heart-rate zones, the plan's week turns over on the right day, and a hard run is spaced from yesterday's even across the start of a new week. Today's run targets are unchanged.",
      "Both apps: a Coach change to your periodisation keeps your place in the block like the program screen does, its preview names the cycle the app shows, and undoing it no longer reverts a later program change. A failed save no longer loses a Coach conversation, and calorie, water and step goals are whole numbers.",
      "Both apps: a nutrition target can be cleared, and stays cleared. The Coach, the daily digest and the 7-day chart count an estimated meal as eaten, as the ring does. A pinch-sized ingredient no longer stops the rest of a meal from logging, and 14 g of a large serving logs as 14 g. In Preview this needs the new build.",
      "Both apps: editing a past bodyweight exercise such as pull-ups keeps its volume at your body weight instead of dropping it to zero, the friends leaderboard and the year in review count bodyweight work and finished sessions only, and a personal record no longer survives a deleted workout after a retry. Past edits are unchanged.",
      "Both apps: moving an activity to the start time of one you deleted now saves instead of being refused.",
      "Behind the scenes: a workout Oura sends during the nightly sync is no longer hidden until the next one. Nothing you see changes.",
    ],
  },
  {
    version: "1.536.0",
    date: "2026-12-04",
    changes: [
      "TrainingAi Preview: a plan progress screen for the AI plan, under Health then Body. It shows your block's phases drawn to scale with where you are and when the next phase starts, sessions done against planned, reps hit and rest kept, each main lift's last four sessions planned against done with On plan, Holding or Behind, the next session's sets, reps and weight, and how your sets felt. After a workout, a card lists each lift that changes next time and why. This needs the new Preview build.",
      "Both apps: the AI now plans each session knowing how your block is going: the phase and its week, sessions and reps against plan, rest, how sets felt and each main lift's trend. A program with a phase set attached takes its phase lengths from that set.",
      "TrainingAi Preview: a lift you log in pounds plans in real dumbbells. Suggested and planned weights round up to the next 2.5 lb, so 16.5 lb reads 17.5 lb, and a suggested drop rounds down to a real step. Its 1RM, history chart and Strength screen read in pounds too. This needs the new Preview build.",
      "TrainingAi Preview: change a set's weight and the sets after it follow. Straight sets copy what you lifted; a ramp keeps its shape. A set you edited by hand is left alone. This needs the new Preview build.",
      "TrainingAi Preview: the exercise preparation bar and the warm-up guide show when you have run over, counting up as +1:12 over in the warning colour. The previous session's date reads as a date. This needs the new Preview build.",
      "TrainingAi Preview: outdoor walks, runs and rides measure distance properly. GPS fixes the phone reports as poor are ignored, the start waits for the signal to settle, and the track is smoothed before it is measured, so a 2.4 km walk no longer saves as 4.6 km. Climb counts only real changes of 3 m or more, and the screen says when the GPS signal is too weak to count. Past activities are unchanged. This needs the new Preview build.",
      "TrainingAi Preview: the morning check-in reads worst to best, left to right, and Home shows your saved sleep answer the right way round. A Good used to show there as Poor. This needs the new Preview build.",
      "TrainingAi Preview: the ring battery is coloured by your own low-battery alert level on every screen, with the word Low beside the colour. This needs the new Preview build.",
      "Both apps: rest today comes only from the app's daily check. The AI plans training and no longer answers rest itself; in the week measured it never had.",
      "Behind the scenes: a cleared weight goal is treated as no goal everywhere, and the test suite and Preview's code checks were tidied. Nothing you see changes.",
    ],
  },
  {
    version: "1.535.0",
    date: "2026-11-30",
    changes: [
      "TrainingAi Preview: the Activity complete screen shows the session in full. Steps come from your strap or your phone, with this session's share of today's walking target; time, distance and pace, marked est. when worked out from your steps and height; your heart rate over the session on its zone bands, with the minutes in each zone and the calories; and your step rate. A card with nothing to show is left out, and typing the treadmill's own distance replaces the estimate. This needs the new Preview build.",
      "Behind the scenes: seven server routes read only an exercise's name and type instead of the whole exercise catalogue, and the test suite's type checks and lock tests were tidied. Nothing you see changes.",
    ],
  },
  {
    version: "1.534.0",
    date: "2026-11-29",
    changes: [
      "TrainingAi Preview: the screens say what they mean. Dates read 24 Nov instead of 2026-11-24, counts read 1 serving and 1 exercise, and wording written for the builders is gone. The button beside Start Set says Skip and its question names the exercise, a day's workout has one Delete workout button, a program's Delete sits inside its row with a confirmation that says your logged workouts stay, injuries are kept in one place, each weight trend names its window, and a day without a score says No score. This needs the new Preview build.",
      "TrainingAi Preview: dates and times are picked, not typed. Twelve fields that asked for YYYY-MM-DD or HH:MM, such as a scan date, a night entered by hand or a supplement reminder, open a calendar or a time wheel. What is saved is unchanged. This needs the new Preview build.",
      "TrainingAi Preview: the Cardio Hub agrees with itself. With a walking plan on it shows the plan's step target only, says what a Behind badge is behind on, draws all seven days of the week, and the Running screen says when you are on the walking plan. This needs the new Preview build.",
      "TrainingAi Preview: the moving background no longer flashes. It redrew itself every minute; it now changes only when the sky or the weather does. This needs the new Preview build.",
      "Both apps: a deload the AI wrote goes back to its own numbers once soreness clears. Before, it stayed lightened for the rest of the day. A plan made while you were finishing a workout of the same session is no longer saved over the slot that workout used; the next open plans afresh.",
      "Both apps: renaming an exercise, the Coach removing or restoring one, and deleting an account can no longer block a program save. A rename that has to wait says the server is busy and changes nothing.",
      "Both apps: the Coach declines an early deload on a manually run program, where it would change nothing, and a lift's name must contain a visible character.",
      "Admins: the red dot on More and the count on Home's profile button show accounts waiting for approval, and open the Admin Console, which shows the same count.",
      "Behind the scenes: the text of a server error that is stored or sent back can no longer carry the values of the query that failed, such as a food or a weight.",
      "TrainingAi Preview: one way to start cardio. The Cardio Hub has a single start, This week lists every day, and a session says why it counted what it did. This needs the new Preview build.",
      "Both apps: a deleted program can be brought back with Undo. It is kept out of sight instead of erased, other devices learn it was deleted, and its name is free for a new program at once.",
      "Both apps: a program, session or lift can no longer be saved with a blank name, and on an AI-planned program the Coach says when the next session is a deload or a test.",
      "TrainingAi Preview: a 4×2 home-screen widget shows the four collection ladders. This needs the new Preview build.",
      "Both apps: a plan made earlier in the day keeps up with what you did after it was made, and editing or re-uploading a workout keeps its sets, their numbers and the session's set count right.",
      "Behind the scenes: each set now stores how it felt, and the old Tasker Health Connect upload route and the unused AI insight table are gone. Deleting an account while the server is busy is limited to ten tries an hour.",
    ],
  },
  {
    version: "1.533.0",
    date: "2026-11-24",
    changes: [
      "On an AI-planned program, a workout now starts in one tap. Every plan is applied as soon as it is made: there is no Accept, and no phase to choose. A phase moves on by itself at the end of its window, a plan the AI is unsure of still applies inside the usual limits, and a deload it prescribes becomes the day's plan. A rest or swap suggestion is a note and never changes your weights. This changes how plans are applied on the AI plan only; other programs are untouched.",
      "TrainingAi Preview: the workout screen on an AI-planned program is one card. Today's plan, the phase as a label, each lift with what moved since your last full session and why, one Start workout, and Deload today instead underneath. A prescribed deload reads Start deload with Train full instead. Accept, Dismiss, Advance phase and the Full / Deload switch are gone from this screen; changing the phase by hand moved to the program editor. This needs the new Preview build.",
      "Both apps: Train full instead on a deload the AI wrote now brings back your program's numbers. Before, the session was logged as full but trained at the deload's weights. Full on any deload now also respects a lift you called Heavy in the weekly check-in and a lift's own rep range and rest, so it can no longer put the bar above that week's limit. This changes plans only when you choose Full on a deload day.",
      "Both apps: a deload offered for one day now ends at your local midnight. While a workout is under way its plan is not swapped by time passing; a sore or sick check-in entered mid-workout still lightens the rest of it. TrainingAi Preview only uploads a workout when it is finished, so for Preview this protection starts once it logs sets as it goes.",
      "Both apps: saving a weekly check-in and changing a lift through the Coach at the same moment can no longer block each other, and a double tap on Apply or on nutrition targets applies once. When the server is busy saving another change it says so, nothing is changed, and you can try again. Opening a workout no longer waits behind a save.",
      "TrainingAi Preview: choosing an activity from Log Activity on the Cardio Hub no longer leaves the sheet stuck over the next screen, which had killed the app. With an activity already open, every start button says An activity is in progress with Resume and Discard, and an activity left behind by a crash can be discarded. This needs the new Preview build and has not been confirmed on the phone yet.",
      "Both apps: a plan's note says when your How did it feel? answer was read and did not change the plan, and why, including in a deload week and on a deload the AI wrote.",
      "TrainingAi Preview: a workout is recorded the way it was trained. Preview uploads a workout when it is finished. If the program had moved into a deload by then, a full-weight workout was stored as a deload, with no 1RM and no personal record, and counted as one of the deload's sessions. It is now stored as full and not counted there. This needs the new Preview build.",
      "Both apps: a day trained as a deload is recorded as a deload day whatever the phase, so its lighter sets write no 1RM and its volume is left out of the week's total. Past workouts are not changed.",
      "Both apps: a rep range, rest, lighter or heavier next time, or a check-in's Heavy, changed while a plan is being made, is no longer lost when that plan is saved.",
      "Both apps: a weekly check-in's Heavy now reaches a lift whose name the AI had written with different capitals or spaces. Before, the hold silently missed that lift. This can lower that lift's weight to the hold, as the check-in said it would.",
      "Both apps: after a rep range or rest change on a deload day, the Coach says that training full today uses the new range or rest.",
      "TrainingAi Preview: Sync now always finishes. Every step has a time limit, the header spinner stops by itself, and the result says what was sent, what is still waiting and what the server refused. Import history keeps a denied or dismissed Health Connect permission inside the app and asks again on the next tap. This needs the new Preview build and has not been confirmed on the phone yet.",
      "TrainingAi Preview: a lift logged in pounds shows its sets in pounds, the Strength screen no longer prints 0 RM, calories and other large numbers get separators, the nutrition card's earned chip reads correctly, a busy Coach says so, and the AI Periodization rows no longer draw as tall blank blocks. These need the new Preview build.",
      "Behind the scenes: a release now stops before changing production when its tag could not be created afterwards, the release Android builds get the memory and download retry the test builds have, six more AI answer formats are checked against what the provider accepts, and a test run that leaves rows behind in the exercise catalogue fails.",
      "Behind the scenes: the Coach, the Next workout card, the session screen, the daily digest and the record of a logged lift work out a session's phase in one place, with fewer database reads. One unused database column is removed, and one is added to record which plan a workout trained.",
    ],
  },
  {
    version: "1.532.0",
    date: "2026-11-23",
    changes: [
      "TrainingAi Preview: the Coach answers again. Every Coach message sent from Preview had failed since 1.530.0, because the AI provider refused one field of the lift change options. No new Preview build is needed for this.",
      "TrainingAi Preview: the Next workout card shows the same weight and reps as the session screen for every kind of program and phase.",
      "TrainingAi Preview: the set card no longer has the 6 to 10 RPE row. A lift is rated once, by How did it feel? after its last set, with As expected already selected. This needs the new Preview build.",
      "Both apps: a tapped Harder or Easier answer now adjusts the next plan in RPE's place. Harder with a missed rep or a falling 1RM cuts the load, Harder alone changes nothing, and Easier with your reps met adds a rep. As expected, or an untouched answer, changes nothing. This changes how plans are made, only for a lift you answer Harder or Easier on.",
      "TrainingAi Preview: fixes from a workout on the phone. The rest screen and the picture-in-picture window lose their 30 second buttons, the picture-in-picture set bar is one colour, it shows the preparation countdown and a red heart, a long header subtitle wraps instead of being cut off, skipping the last exercise no longer finishes the workout, and a lift with no estimate no longer shows 0 RM. These need the new Preview build.",
      "TrainingAi Preview: four small weekly check-in fixes. These need the new Preview build.",
      "Behind the scenes: a test now checks every option list the AI is given against what the provider accepts, without calling it.",
    ],
  },
  {
    version: "1.531.0",
    date: "2026-11-22",
    changes: [
      "TrainingAi Preview: a weekly check-in. After your week's last planned session (or from Sunday 5 pm), Home offers a one-minute review: how each main lift felt, whether anything hurt, a lift to swap, and days off or a shorter session next week. Light, pain and a swap are only offered, and nothing happens until you tap. Days off and a shorter session apply as you typed them. Every change can be undone. This needs the new Preview build.",
      "Both apps: a lift you call Heavy in the check-in gets no more than the heaviest weight you lifted last time, for the week the check-in covers. Heavy with a missed rep also takes one plate step off. This changes how plans are made, only for a lift you answer Heavy on.",
      "TrainingAi Preview: open the Coach from a lift (the ... on an exercise row, Change today on Home, Adjust on the recap, or the Next workout card). It shows that lift's next sets, reps and weight and offers one tap per change: too heavy, too light, more reps and less weight, swap, it hurt, or why this weight. Nothing changes until you apply it. The program editor has a Rep range row on each saved lift. This needs the new Preview build.",
      "Both apps: the daily check also suggests rest when readiness is very low, when sleep and HRV have both run well below your usual, or when blood oxygen has run below your usual, using the same cut-offs as the AI plan. This changes when rest is suggested.",
      "TrainingAi Preview: every screen has the same page header with Back in the same place. Settings and Health Connect now look like About, and Muscles worked on the guided workout moves into the Options menu. This needs the new Preview build.",
      "Both apps: a workout plan's note names the muscle groups the session leaves under their weekly target, as of when the plan was made. No plan changes.",
      "Both apps: renaming an exercise onto a name that already has a personal record removes the old name's leftover record, so your record count is right. A record written just after a rename lands under the new name, and a rename that waits too long says busy, try again.",
      "Both apps: the Next workout card shows the same weight and reps as the session screen for a lift with its own settings. A plan note's minutes wording is no longer garbled by three sentence shapes, and an injury logged through the Coach is dated by your day.",
      "Behind the scenes: a used-up one-off lift step is cleaned from other stored plans, and tests and the Android build checks are steadier.",
    ],
  },
  {
    version: "1.530.0",
    date: "2026-11-22",
    changes: [
      "Both apps: a lift's 1RM trend now compares its latest estimate with the one before it, so it can read \"down\" when a lift has dropped. Before, it was compared with your all-time best and almost never did. This changes how plans are made: a lift that has dropped can have its next weight eased, and it no longer earns extra reps or sets.",
      "Both apps: food scans, meal plans and meal top-ups take their per-100 g numbers from a reference table of common foods (USDA), or from your own barcode-scanned foods, whenever the food is recognised, so the same food gets the same numbers everywhere. The scan's confidence badge now reflects how much of the meal was recognised, and a top-up first tries a couple of staple foods by simple arithmetic.",
      "TrainingAi Preview: ask the Coach to change a lift (higher reps and lighter, more rest, one set more or fewer, one plate lighter or heavier next time). You see a card with the new numbers, can apply it, and can undo it. This needs the new Preview build. Plans change only for a lift you change this way.",
      "Both apps: an activity logged with the same start and end time is no longer treated as lasting a whole day. This affects heart-health minutes, walking and the stress views. No past verdict changes for existing data.",
      "Both apps: renaming an exercise keeps its starting 1RM and settings, and no longer fails when you already have a record under the new name.",
      "Current app: Health Connect sync no longer copies another workout's numbers onto an activity with the same start and end time.",
      "Behind the scenes: the coach's recovery read and the daily Oura reconcile now use source-neutral shapes, there is one set of rules for every AI call, and storage is prepared for rest periods and day tags.",
    ],
  },
  {
    version: "1.529.0",
    date: "2026-11-22",
    changes: [
      "Both apps: the \"unusual day\" question about your readiness now follows the day's score. If the score changes after the question was first asked, a question you haven't answered yet is brought up to date with it.",
      "Both apps: once you have rated how an unusual day felt, a later answer to the same question no longer replaces your rating.",
      "TrainingAi Preview: the walking week now says where you stand: Week met, On track or Behind.",
      "Both apps: the trainer also reads how you did on each exercise's last session (rest between sets, reps against plan, how it felt). For now it only records this: nothing about it is shown and no plan changes.",
      "TrainingAi Preview: choose a walking plan or a running plan, and see your walking week on the Cardio Hub.",
      "TrainingAi Preview: you can enter starting 1RMs when building a program, use your earlier training data as a baseline, and your food region and label style are saved to your account. Tap a muscle to see its 6-week tonnage trend.",
      "TrainingAi Preview: each kind of number (volume, distance, water, XP, counts) is written the same way on every screen.",
      "Behind the scenes: dependency security patches and some tidying of shared helper code, with no change to what you see.",
    ],
  },
  {
    version: "1.528.0",
    date: "2026-11-21",
    changes: [
      "Both apps: the \"When the day ran stressed\" chart is back for days since the ring moved to Oura Cloud, estimated from your heart rate while you were still. It is one continuous line: dotted where you were moving, with stretches of elevated stress filled amber and a strip marking when you were moving or asleep. A note under the title says how the day was worked out.",
      "Both apps: the stress band on the heart-rate day chart now points up for more stress, the same way as the stress chart.",
      "Both apps: signing out ends that sign-in on the server too, and changing your password ends your other sign-ins.",
      "Both apps: the trainer chat knows which screen and lift it was opened from, can look up an exercise, and gives you a searchable list when it asks you to pick one.",
      "Both apps: a workout plan that is out of date is refused in four more places, the Deload or Full choice is stored on every new workout, and a workout review no longer takes its \"before\" numbers from an expired plan.",
      "Current app: on a day rest is suggested, the line beside Rest and Full no longer reads \"0 sessions in a row\" when a drained or sick check-in is the reason.",
      "TrainingAi Preview: after an exercise's last set the rest card asks how it felt: easier than expected, as expected or harder than expected. It starts on As expected, so you only tap when it differs. Nothing uses the answer yet.",
      "TrainingAi Preview: the picture-in-picture window is one card in every state, with the exercise, where you are in the session, the set and load, and a labelled clock that always counts. Before the first set it says Ready instead of a rest clock stuck at 0:00.",
      "TrainingAi Preview: a walk you didn't record stays on offer in Home's updates until you save or dismiss it, as in the current app.",
      "TrainingAi Preview: text follows your phone's font size setting down as well as up; Progress shows when each lift was last trained; a past day's resting heart rate, HRV and steps move into their own Daily vitals card; and Week in review no longer repeats a record's exercise name.",
      "TrainingAi Preview: Home's recommendation card says why it suggests rest or a deload. The Full and Deload toggle swaps the exercise list at once and says the difference before you flip. On an ordinary day Start is the one button, and a swipe left reveals Rest.",
      "TrainingAi Preview: on a day your readiness is outside your usual range, Home asks how you feel in its own card at the top, whatever cards you have switched on, and the sentence always matches today's score. Energy shows your morning level while it waits for the ring's first heart-rate upload.",
      "TrainingAi Preview: the app has its own launcher and notification icon, and icons replace emojis throughout; the energy scale is a battery that fills. The Training calendar's title sits on one row, the Zone minutes card loses its empty band, and Home's heart-rate card gains the orange workout band, a dashed Estimated line and an axis fitted to the day.",
      "TrainingAi Preview: change your password from Account. Moving backgrounds start switched off on a new install, the blocked-notifications notice also covers meal reminders and the ring battery alert, and a guided walk on a treadmill is paced by heart rate instead of reading Stopped.",
      "TrainingAi Preview: the Level pill, the Strength Trend fade and the Light theme's Body Weight and Sleep headings match the current app, and Year in review no longer has a render error.",
      "Behind the scenes: only the owner's account can read every account's error events and feedback or run the database tools. The day timeline and the energy budget read activities in a source-neutral form, with no number changed. Shadow readiness ignores temperature from before the account re-key. Developers can sign Preview in and check its screens in a browser, with a check that no release build can carry that sign-in, and the route smoke test runs against a production build after each merge.",
    ],
  },
  {
    version: "1.526.0",
    date: "2026-11-20",
    changes: [
      "Both apps: a workout plan names one time budget, the one it was fitted to, and its note says plainly when a slower day may run over. A lift's set count is held to your phase's range, so one lift can no longer jump two sets in a single plan.",
      "Both apps: changing a lift through the trainer chat rebuilds that session's plan instead of leaving the old one in place, and undoing the change can no longer bring back a plan made for the other lift. On an AI-planned program the chat no longer offers the progression style, which that plan does not use.",
      "Both apps: a deload plan whose deload has already ended can no longer be accepted from a stale screen.",
      "TrainingAi Preview: after the network drops and comes back, screens recover by themselves without restarting the app, Sync now finishes and says what it did, and a paused history download resumes.",
      "TrainingAi Preview: Health Connect switched on with no permission reads as Needs permission. It is no longer counted as a change waiting to upload, and it no longer makes Sync now fail.",
      "Behind the scenes: a readiness update from Oura that changes only its contributors is scored straight away, and the database gains storage for the new per-exercise effort answer (easier, as expected, harder), which nothing shows or uses yet.",
    ],
  },
  {
    version: "1.525.0",
    date: "2026-11-20",
    changes: [
      "Both apps: a deload ends by itself. Once a session type has done its deload sessions, the next plan takes it back to the phase it was in before, with no tap, and once the program is aligned its deload ends after the program's deload week. A move to the phase a session type is already in no longer restarts it.",
      "Both apps: choosing Full on a deload week keeps that session's 1RM estimate and personal records. Personal records and the year review now skip implausible 1RMs and unfinished workouts.",
      "Both apps: readiness is scored as soon as Oura sends the night, so days you don't open the app have a readiness score too, and the score is the same whichever of Oura's documents arrives first. Body Battery follows the updated score.",
      "Both apps: Oura is asked for every permission it offers, including the stress permission resilience needs. Reconnect Oura once after this release to grant them. The ring battery is read on quiet days too.",
      "Both apps: linking Google onto a password account now also ends the old password's web sign-ins, and signing out from the phone's sign-in page or with a slow clear always finishes.",
      "TrainingAi Preview: the Android Back key on a workout's summary goes back to the workout instead of finishing it, and history, the day screen, the workout card and the calendar agree with workouts still on the phone.",
      "TrainingAi Preview: the body-fat trend plots weigh-ins only, and a dose logged offline stays on Home's timeline while it uploads.",
      "Behind the scenes: an outbox edit that moves an activity to another date reaches the server, cached zone minutes stay right when a sync lands mid-read, and code for an unused AI insights table is removed ahead of dropping the table.",
    ],
  },
  {
    version: "1.524.0",
    date: "2026-11-17",
    changes: [
      "Both apps: readiness is re-centred so a normal day reads about 75 instead of about 50. Every rest and deload rule moved with it, and older days keep the decisions they had; the \"Readiness is low\" notification fires about as often as before.",
      "Both apps: the program now holds one training phase and every session type follows it, counted in training weeks, so one muscle group no longer gets high-volume and near-maximal work in the same week.",
      "Both apps: since the ring moved to Oura Cloud a workout gets a heart-rate reading every few minutes. Inside a workout or activity, the time between readings now counts in full (up to 5½ minutes), so a workout no longer counts only about 40% of its zone minutes. All-day time is counted as before.",
      "Both apps: the daily deload explanation lists only what drives it; the soreness, HRV and sleep-trend lines are gone. A set's heart rate is judged over its peak window, and per-set heart rate is hidden when the readings were too sparse to trust.",
      "Both apps: signing out stays signed out, even when a request was still in flight. Linking Google ends the old password's phone sign-ins, and an Apple sign-in activates an invited account only when Apple confirms the email.",
      "Both apps: an AI-built program is checked in code for set totals, time budget and back-to-back muscles, and typing an exercise the library already has no longer asks the AI.",
      "Current app: the phone's own walk detector is gone (it raised 898 possible walks since 17 Oct and saved none). Walks are offered from the day's movement data, and not when Oura already recorded that workout.",
      "TrainingAi Preview: the body composition card leads with what the scale measures, weight and body fat, with a body-fat trend; the other figures are folded into a section that says they are estimated from weight, height, age and sex.",
      "TrainingAi Preview: each dose shows on Home's day timeline at the time you logged it, with where it sits in its vial; a tap opens the vial sheet.",
      "Behind the scenes: the walking plan's engine (targets, how a minute counts, marking a walked day done), a faster heart-rate index, fewer repeated database reads, deleted workouts left out of heart-rate summaries, Preview start-up timings, an approval-gated clean-up job for old bad rows, a new sign-in cut-off column that nothing reads yet, and docs and checks brought in line with the code.",
    ],
  },
  {
    version: "1.523.0",
    date: "2026-11-15",
    changes: [
      "Both apps: accepting a deload the app offered for one day's reason (soreness, a poor night, a missed-reps run) lightens that session only. It no longer moves the whole session type into a deload phase for the next two or three weeks. Choosing Deload from the phase list still moves the phase.",
      "Both apps: a session counts toward its training phase by when you finished it, and the missed-reps check compares last session's reps with what that session planned, not with the plan written since.",
      "Both apps: a sore muscle the app ticked for you no longer lightens an exercise by itself. Only a tick you add yourself does.",
      "Both apps: the year review counts finished workouts only, and a heart-rate zone day the ring has no record of stays empty instead of reading as zero minutes.",
      "Both apps: the friends feed loads faster because each friend's picture is sent once, and a profile picture is limited to 200 KB.",
      "TrainingAi Preview: when Oura stops sharing your data, the Oura card says Stopped and offers Connect again, and the \"Oura · updated\" line on Readiness and Sleep keeps showing when data last arrived.",
      "Behind the scenes: the Oura Cloud connection retries saving a refreshed sign-in, reports documents it could not read and stored sign-ins the server can no longer open, gives up on a slow read in time for Oura to retry, and once a week re-reads the last 14 days.",
      "Behind the scenes: ids sent by the app (a phase set, a program session, a recorded run) are checked against your own records before they are stored, and the exercise picture lookup and friends feed are rate limited.",
      "Behind the scenes: Next.js, Sentry, sharp and zod are on their patched releases, unused source files are removed, and two read-only maintenance jobs can check personal records and heart-health scores.",
    ],
  },
  {
    version: "1.522.0",
    date: "2026-11-15",
    changes: [
      "Both apps: the workout recap is written from the session's own numbers instead of by the AI. The same workout now reads the same every time you open it, and the recap still appears when the AI is unavailable.",
      "Both apps: heart-rate zones, the cardio week and the heart-rate profile load faster. The 90 days of heart rate behind them are worked out once a day instead of on every request. No number changes.",
      "Both apps: the nutrition goal recommendation and your body details always use your most recent weigh-in, by date.",
      "TrainingAi Preview: Back returns to the screen you came from, at the place you left it. Android's Back goes to Home from another tab, and tapping the tab you are on scrolls it to the top.",
      "TrainingAi Preview: buttons and cards dim when pressed, and small controls have a larger touch area. A pace no longer reads 5:60, and a workout's volume and the week's nutrition average read the same on every screen.",
      "TrainingAi Preview: after you log a planned meal, the day's remaining plan meals re-balance to what is left, the same rule the current app uses.",
      "TrainingAi Preview: a connection that drops for a moment during a workout is no longer reported as a fault. Your sets still sync on the retry, as before.",
      "Behind the scenes: the server keeps a per-day record of which TrainingAi Preview builds are calling it, and can name a minimum build (none is set), so an old build can be told to update when one is needed.",
      "Behind the scenes: server code no longer imports screen code, and a rule keeps it that way.",
      "Behind the scenes: a program the AI builds and one it changes in the builder chat are cleaned by the same code, and the next-session read fetches only the exercise names and muscles it uses.",
    ],
  },
  {
    version: "1.521.0",
    date: "2026-11-12",
    changes: [
      "Both apps: a workout plan written on a sick or rest day now ends at midnight instead of lasting a week, and a plan you haven't used for a week is written fresh the next time you open that session. An expired plan no longer shows on the workout screen or pre-selects Deload.",
      "Both apps: a timed distance test (Cooper, 6-minute walk) that ends with the screen off no longer counts the distance walked after its end, so its distance and VO2max estimate stop reading high.",
      "Both apps: the Body tab's time worn reads the generic wear figure, so another ring or watch could feed it the same way.",
      "Current app: Home drops yesterday's Day in review in the morning when the app stayed open overnight.",
      "TrainingAi Preview: reminders you add yourself fire on your profile's time zone, not the phone's clock, and show the app's icon instead of the Android robot. It can start a session offline while its plan is being refreshed, using your program as written.",
      "TrainingAi Preview: a scanned food whose calories and macros disagree is flagged, a correction like \"it was 300 g\" is worked out on the phone instead of asking the AI again, and an exercise's history shows its Heart & Recovery card.",
      "TrainingAi Preview: fixes from the 10 Nov phone pass: the Home card menu opens on a long press, cards keep their place when switched off and on, Log Food starts clean after you close it, the activity heart-rate chart shows local times, and the Sleep sheet no longer reopens on its own.",
      "Behind the scenes: error reports leave out the values a failed database query echoed back; the night-temperature count is kept per algorithm version; the server can tell the native app about its newest release build, for a notice in About; and the switch-over runbook and its install script are tightened ahead of moving to the native app.",
    ],
  },
  {
    version: "1.520.0",
    date: "2026-11-09",
    changes: [
      "Both apps: applying a goal recommendation in weekly mode saves your daily steps and water goals, not seven times them, and a calorie target with a decimal saves as a whole number instead of failing.",
      "Both apps: a sleep score from an older night no longer shows as today's, and while you've marked a night as partial its sleep verdict stays hidden.",
      "Both apps: editing a food log after duplicate foods were merged keeps the grams you entered, and a personal record is dated by when you lifted it, not when it uploaded.",
      "Both apps: a change saved while your phone was syncing is no longer missed, a long run of changes saved at the same moment no longer stalls the sync, and a workout Health Connect also recorded counts once in heart health.",
      "Current app: the day-review and Sunday recap reminders follow your profile's timezone, and a bedtime after midnight now gets its wind-down reminder.",
      "TrainingAi Preview: sends the current app's supplement, meal, before-bed, day-review and Sunday recap reminders, under the same switches. While both apps are installed you may get each one twice.",
      "TrainingAi Preview: offers walks you didn't record on Home, keeps the strap connected through a locked gym workout, and shows a running clock on the activity notification.",
      "TrainingAi Preview: guided walks, fitness tests and free activities record what the current app records. Workouts show \"New Personal Record\", keep their numbers right after an edit, a rename or a deload, and let you save or discard a workout left running for hours.",
      "TrainingAi Preview: nutrition matches the current app, with meal tracking, plan estimates, barcode lookup, merged foods and the budget bar's colours.",
      "TrainingAi Preview: picks up the accent colour you chose in the current app. Its Sleep chip shows a dash for a night with no score, and Home refreshes on its own once the morning Oura hand-off lands. A change the server refuses is set aside in Sync health instead of holding up the rest.",
      "Behind the scenes: a burst of uploads can no longer tie up every database connection; error reports leave out the values a failed query carried; the link-safety check understands every form of IPv6 address; and a weigh-in dated in the future is refused.",
    ],
  },
  {
    version: "1.519.0",
    date: "2026-11-05",
    changes: [
      "Both apps: your heart-rate zones, running plan, cardio week and the Activity score's zone minutes now follow the same resting-heart-rate rule as Body Battery: when a device changes how it measures, they start a fresh average for it. Nothing changes until a device actually does.",
      "Behind the scenes: Body Battery, readiness, the weekly digest and the coach read daytime stress and recovery the same device-neutral way. No number you see changes.",
    ],
  },
  {
    version: "1.518.0",
    date: "2026-11-05",
    changes: [
      "TrainingAi Preview: the phone's own sleep figures count restless minutes and treat a night your device recorded incompletely as a partial night, the same as the server. On such a night the \"ring was off\" switch shows on and locked, with a line saying why.",
      "Both apps: when a device changes how it measures, Body Battery's, readiness's and the planner's personal averages start again for that device, as the Sleep Score's already do. Nothing changes until a device actually does.",
      "Behind the scenes: scoring reads what each device's data can do instead of checking which device it is, and readiness reads its temperature, recovery and stress inputs the same device-neutral way. No score changes.",
    ],
  },
  {
    version: "1.517.0",
    date: "2026-11-05",
    changes: [
      "Both apps: Body Battery drops when you train and walk. When your heart-rate data is too sparse to show a workout or your steps, they now count against your session and step goals, so a full day ends near empty and a rest day holds.",
      "Both apps: readiness counts yesterday's activity once, from its finished Activity score, instead of twice.",
      "Both apps: the Sleep Score counts restlessness again from your device's movement data, and a night your device says it recorded incompletely counts as a partial night. When a device changes its sleep algorithm, its normals start again.",
      "Both apps: the Activity score's move-every-hour part works before you have a resting heart rate, and its zone minutes, your heart-rate zones and Body Battery now share one resting-heart-rate rule.",
      "Both apps: your average bedtime uses when you actually fell asleep, and the heart-rate recovery card no longer drops sets from early on the first day of its window.",
      "Current app: the phone keeps each night's real sleep start, wake and awakenings, so the Health sheet shows the same awakenings offline as online.",
      "Oura: the app now asks Oura for permission to read the ring's battery. Reconnect Oura once in Preview (More → Devices & connections) to grant it.",
      "TrainingAi Preview: every walk, run and treadmill recording shows your step rate from the strap, and the strap stays connected with the screen off on treadmill and indoor activities.",
      "Behind the scenes: a night's heart-rate variability now records whether it came from the full series or the device's own average; the readiness comparison model's weights are updated; and the rule that every device is just a source is written into the project's guides.",
    ],
  },
  {
    version: "1.516.0",
    date: "2026-11-04",
    changes: [
      "Both apps: readiness scores your overnight recovery from our own reading of Oura's heart-rate data, the way it did with the ring, instead of Oura's 0–100 figure.",
      "Both apps: your sleep timing, sleep schedule and the Body Battery wake-up now use when you actually fell asleep and woke up, from Oura's sleep stages, not when you got into and out of bed. Awakenings are counted the same way.",
      "TrainingAi Preview: the Estimated 1RM card's spacing matches the current app.",
      "Behind the scenes: the readiness model comparison reads the same recovery input as the live score; two never-opened Preview screens are gone; and the Android builds keep the NDK cached so a download hiccup no longer fails them.",
    ],
  },
  {
    version: "1.515.0",
    date: "2026-11-03",
    changes: [
      "Both apps: the low-readiness alert no longer follows an illness or high-stress alert you already had that day.",
      "TrainingAi Preview: rows for features that work no longer say \"Coming soon\", and Health → Body → Devices & integrations opens your devices.",
      "TrainingAi Preview: the Oura Ring card says when the last battery reading came in, instead of showing an old one as the current charge.",
      "TrainingAi Preview: About shows the app version and build, the code it was built from, and the server's version.",
      "TrainingAi Preview: the interval walk paces you by speed, then heart rate, when the strap gives no step rate, and keeps its tally if the walk restarts.",
      "TrainingAi Preview: a dose's weight response covers the whole vial.",
      "TrainingAi Preview: your workout program and health records stay put when a captive portal or proxy answers in the server's place.",
      "Behind the scenes: when Oura refuses a data type, its reason is now recorded so the missing permission can be found; clock minutes are right in time zones whose daylight-saving change falls at midnight; and the new app's release build checks itself correctly.",
    ],
  },
  {
    version: "1.514.0",
    date: "2026-11-02",
    changes: [
      "TrainingAi Preview: see which phones are signed in and sign one out, under More → Devices & connections → Signed-in devices.",
      "TrainingAi Preview: walks, runs and guided walks now record your chest strap's heart rate and show it live.",
      "TrainingAi Preview: the interval walk paces you by your step rate from the chest strap, and saves how well you kept to each block's pace.",
      "TrainingAi Preview: walks, runs and guided walks keep recording your route with the phone locked.",
      "TrainingAi Preview: the illness, high-stress and low-readiness alerts from the current app, with a switch in Settings.",
      "TrainingAi Preview: mark a night as partial from its sleep card when the ring was off for part of it.",
      "TrainingAi Preview: all 22 session icons in the picker, and Coach replies show links, tables, italics and numbered lists.",
      "TrainingAi Preview: the calorie line shows what came from workouts and steps, card headers no longer keep an empty status slot, and Health's header has its divider back.",
      "TrainingAi Preview: a captive portal or a proxy error page no longer signs you out.",
      "Behind the scenes: the readiness model comparison now counts days from 29 Oct, the first full day on the new readiness code, and the tools for moving to the new app (its release build and a safe install step) are in place.",
    ],
  },
  {
    version: "1.513.0",
    date: "2026-10-28",
    changes: [
      "TrainingAi Preview: Nutrition, Progress, Heart rate, Home, More and Week in review now match the current app more closely, from type sizes and spacing to the small icons and the Recovery chart curves.",
      "TrainingAi Preview: the supplement list no longer jumps while a tick saves, Your Year's months follow your timezone and never wrap, and \"Feature Request\" fits on one line in Feedback.",
      "TrainingAi Preview: the explainer cards read better with TalkBack, and a factor that is still learning keeps its heading.",
    ],
  },
  {
    version: "1.512.0",
    date: "2026-10-28",
    changes: [
      "TrainingAi Preview: End of Day says there is nothing to summarise yet on a day with nothing logged, instead of waiting forever.",
      "TrainingAi Preview: Home's tinted cards are coloured all the way to their bottom edge.",
    ],
  },
  {
    version: "1.511.0",
    date: "2026-10-28",
    changes: [
      "TrainingAi Preview: Health → Training's calendar title no longer gets cut off; it sits above the month controls.",
      "TrainingAi Preview: the explainer cards on Readiness, Sleep and Heart rate now look like the current app's, with the same headings, coloured badges and bullet layout.",
      "TrainingAi Preview: Week in review's \"Your week\" paragraph keeps a bullet between its points.",
      "Behind the scenes: a night can now be marked partial, which keeps its length out of your sleep score and averages while its heart rate, HRV and breathing still count. The button to mark one comes in a later release.",
    ],
  },
  {
    version: "1.510.0",
    date: "2026-10-28",
    changes: [
      "Behind the scenes: the database gets room to mark a night as partial, ready for keeping a night you only partly wore the ring out of your sleep stats. Nothing you see changes until a later release uses it.",
    ],
  },
  {
    version: "1.509.0",
    date: "2026-10-27",
    changes: [
      "Behind the scenes: the phone's list of merged-away foods can no longer lose an entry when a sync and a day's food list update it at the same moment, and signing out now stops a waiting sync before the wipe starts.",
    ],
  },
  {
    version: "1.508.0",
    date: "2026-10-27",
    changes: [
      "Behind the scenes: two syncs that overlap on the phone now apply one after the other, so an older one can no longer undo a newer one, and signing out while a sync is waiting no longer lets it write the old account's data back.",
      "Behind the scenes: once look-alike foods are merged, a merged-away food stays out of food search on every device, while a meal another device logged against it still shows in that day's diary.",
    ],
  },
  {
    version: "1.507.0",
    date: "2026-10-27",
    changes: [
      "TrainingAi Preview: a network or gateway error page no longer throws away a queued weigh-in, chest-strap heart rate, activity, Apple Health import or Health Connect import. Only the server's own refusal does; anything else is tried again.",
      "TrainingAi Preview: the \"kept on this phone only\" notice stays in Home's header until you have seen it, and the Health screens no longer treat it as an error.",
      "Behind the scenes: before the look-alike foods merge calls a group exact, it now also checks fibre, sugar, sodium and saturated fat, and it leaves alone any group that would push a quantity outside 0.01 to 100. Your data export keeps a merged-away food that a log or saved meal still names. The merge still runs only when the owner approves.",
      "Behind the scenes: food quantities use one range across the app, the server and the phone, and the phone brings back a merged-away food if the server restores it.",
    ],
  },
  {
    version: "1.506.0",
    date: "2026-10-27",
    changes: [
      "TrainingAi Preview: the home-screen widgets show today and roll over at midnight in your profile's timezone, not the phone's.",
      "TrainingAi Preview: a change the server refuses stays on your phone, and its notice waits until you have seen it. A patchy-network error no longer throws away a good change, and an answer for a day with no verdict no longer holds up the rest.",
      "Behind the scenes: an admin job can merge look-alike foods in My Foods, with a dry run first. It runs only when the owner approves. The web stress chart's line and measured time are right on daylight-saving days, the phone's database finishes opening before the first read, and a few broken characters are fixed.",
    ],
  },
  {
    version: "1.505.0",
    date: "2026-10-27",
    changes: [
      "Behind the scenes: the database gets room to mark a food as retired, ready for merging look-alike foods in My Foods. Nothing you see changes until a later release uses it.",
    ],
  },
  {
    version: "1.504.0",
    date: "2026-10-27",
    changes: [
      "Treadmill steps now count in the collection's steps too, as they already do everywhere else.",
      "The current app's remaining warnings, done ticks and over-budget figures use the same bright red, amber and green as the rest of the app.",
      "TrainingAi Preview: on a daylight-saving day, Home's heart rate card follows the clock and no longer marks the skipped hour as not recorded.",
      "Behind the scenes: the workout prescription compares SpO2 only within the device you wear, a movement log that runs past midnight and the energy balance day follow the clock on daylight-saving days, and a first launch waits for the phone's database before checking whose it is.",
    ],
  },
  {
    version: "1.503.0",
    date: "2026-10-27",
    changes: [
      "TrainingAi Preview: admins can reset a user's data or delete their account from the Users screen, the timeline's Woke up and the Wake Time trend use the time you woke, the picture-in-picture window uses the app's colours, and a low ring battery alert is no longer held back by the phone's previous account.",
      "Behind the scenes: on a daylight-saving day, active energy and the heart rate graph follow the clock, the Oura backfill tidies every day of its range, and an admin reset has a written runbook.",
    ],
  },
  {
    version: "1.502.0",
    date: "2026-10-27",
    changes: [
      "Weights show in kg everywhere, so a dumbbell you enter in pounds reads in kg in History, records and the workout window. Pounds stay only on the wheel where you enter the weight.",
      "The sleep header and Home's sleep line end at the time you woke, not when the ring stopped recording.",
      "A day you mark as finished logging today says it counts toward your maintenance estimate from tomorrow.",
      "Red, amber and green read as one bright colour each, in both apps.",
      "TrainingAi Preview: pause a workout and the pause comes off its time; the picture-in-picture window follows your set, rest or pause; Energy shows your current level; the done screen writes a recap only when you ask; a set with no usable heart rate says so instead of failing; settings explain the rest alarm; you can answer an estimated meal from its row or its reminder; the ring's battery and battery health; when Oura last sent data; and the trophies you pin are saved to your account, so friends see them.",
      "Admins can manage users, invites, feedback, errors, AI usage, exercises and data jobs from Preview, make or remove admins, and reset a user's data or delete an account that has data. Only the owner can remove an admin or touch the owner's account.",
      "Behind the scenes: the Oura backfill tidies away sessions and workouts deleted in the Oura app, the Day screen reads heart rate once, a daylight-saving day ends at local midnight, a friend's meal library has its server side, the triage agent can read the data behind a feedback report, and more tests pin last week's fixes.",
    ],
  },
  {
    version: "1.501.0",
    date: "2026-10-26",
    changes: [
      "Behind the scenes: the database gets room to record how long a workout was paused, where a ring battery reading came from, which account a read-only check looked at, when an account's sign-ins were last reset, the trophies you pin, and when Oura last sent data. Nothing you see changes until the next release uses them.",
    ],
  },
  {
    version: "1.500.0",
    date: "2026-10-26",
    changes: [
      "Each day's Activity score is now worked out once the day is over and then kept, so a past day no longer changes with when you last opened the app, and readiness reads yesterday's finished score. The strength part counts the last 7 days, not 8.",
      "A treadmill session's steps now count toward the day's steps everywhere, including the Activity score, readiness and achievements, not just the screens.",
      "On Oura days, the Activity score counts the hours you moved from Oura's own minute-by-minute activity, and zone minutes come only from heart rate dense enough to trust.",
      "Your night's HRV is worked out from Oura's 5-minute readings, the way the ring's was, and your sleep score and personal normals learn from the device you wear, so ring nights and Oura nights are no longer mixed.",
      "Readiness measures how far each reading is from your normal on a steadier scale, and the workout prescription budgets sets against the same weekly target the Training card shows.",
      "Sleep stages read in hours and minutes everywhere, the morning check-in no longer asks how you compare with normal, and the Day screen shows Oura's temperature difference.",
      "A workout Health Connect removed by mistake comes back when it reappears, a session you delete in the Oura app disappears here too, and deleting your account also disconnects Oura.",
      "TrainingAi Preview: Energy leads Home, a weigh-in shows as a banner on any screen, the route map shows map tiles when online, three home-screen widgets (Today, Next workout with Train instead, Nutrition and water), the collection as a tier chain, the readiness question only on unusual days, and Preview stays signed in by renewing its sign-in.",
      "Behind the scenes: a daytime resting heart rate and Oura's revisions to a night are recorded, the shadow readiness model moves to version 5, unused admin probes are retired, and a day's Activity score is never stored from a read that failed.",
    ],
  },
  {
    version: "1.499.0",
    date: "2026-10-26",
    changes: [
      "Behind the scenes: the database gets room to record when Oura revises a night, a daytime resting heart rate, sessions deleted in the Oura app, whether a workout's heart rate was dense enough to trust, and why a workout was deleted. Nothing you see changes until the next release uses them.",
    ],
  },
  {
    version: "1.498.0",
    date: "2026-10-25",
    changes: [
      "TrainingAi Preview no longer closes when you open Home during a workout, the lock-screen workout keeps updating while the app is in the background, and Voice can ask for the microphone.",
      "After you apply or undo a Coach change, the programme, the next session and the workout card show it straight away.",
      "The daily digest, a session's explanation and the nutrition goal explanation appear straight away, written from your own figures without an AI call.",
      "Body composition updates from each weigh-in again since the ring moved to the Oura app, and a deleted reading no longer feeds it.",
      "TrainingAi Preview shows the same kcal left on Home, Body and End of Day.",
      "Behind the scenes: an empty Health Connect read no longer removes your imported workouts, and the heart-rate recovery backfill keeps a valid drop on a session's last set.",
    ],
  },
  {
    version: "1.497.0",
    date: "2026-10-25",
    changes: [
      "TrainingAi Preview looks like the current app: Home, Health (Training, Progress, Heart rate, Week in review), Nutrition, Cardio Hub and More match it, the text is set in the same typeface, and controls are back to the current app's size.",
      "In TrainingAi Preview, an active workout shows on the lock screen and in the notification shade with the exercise, the set and a rest countdown that keeps running with the screen off, and the picture-in-picture window shows the same.",
      "TrainingAi Preview can log a set by voice, and its Training Load card adds a weekly line showing whether your training block is building or easing.",
      "In TrainingAi Preview, a sign-in left unfinished clears itself, Back from editing a meal returns to the meal library, and Data & Sync lists any upload the server refused, with Retry and Discard.",
      "You can set your own weight-response target band on the vial sheet, as a percentage of bodyweight per week.",
      "The Oura settings show a connection Oura refused as needing a reconnect instead of connected, and the Meals vs sleep card says which meal time it used.",
      "Behind the scenes: Health Connect workouts are matched by their record id and removed when deleted there, heart-rate recovery is measured from when a set actually ended, and a recompute can clear a stale best.",
    ],
  },
  {
    version: "1.496.0",
    date: "2026-10-25",
    changes: [
      "When Oura stops sharing a kind of data, or the Oura connection needs signing in again, the app notices and reads that data from Health Connect again instead of waiting for Oura.",
    ],
  },
  {
    version: "1.495.0",
    date: "2026-10-22",
    changes: [
      "The features that went quiet when the ring moved to the Oura app read Oura again: workout suggestions and deload alerts use last night's temperature, the supplement heart-response and dose cards show your nights, and the timeline, VO₂ max and the bedtime suggestion are back.",
      "Your running plan's heart-rate zones come from your 28-day average resting heart rate, the same figure your zone minutes are counted with, instead of a reading up to three months old.",
      "Activity goals use your latest weigh-in rather than the oldest one in the last four weeks, and the readiness stored for a day is the one you saw, after any illness adjustment.",
      "After the app update, the scale no longer says \"logged\" for a reading it set aside as someone else's, and \"additional reading today\" shows again.",
      "Behind the scenes: Oura's own Health Connect copies are skipped while Oura is connected and read again if it disconnects, Health Connect workouts keep their record id, and day windows count calendar days.",
      "TrainingAi Preview gains the Bluetooth scale, the route map on an activity, the heart-rate recovery card and a 90-second rest when a set has none, and its charts and cards match the current app.",
    ],
  },
  {
    version: "1.494.0",
    date: "2026-10-20",
    changes: [
      "Workouts Oura recorded that you didn't log now count toward the day's calories burned, and one you delete in the Oura app stops counting. A walk you logged that Oura also recorded counts once, and a saved detected walk's steps are no longer counted twice.",
      "A treadmill session's steps are added to the day's step count, the same on every screen. Outdoor walks and runs aren't added twice, because the ring already counted them.",
      "On a night with more than one sleep window, the sleep card shows the whole night, and it opens with the same figures it shows once online. Naps and short Oura periods stay out of the night.",
      "When Oura sends, revises or deletes a night late, that day's scores are worked out again, and a workout's heart rate fills in when Oura's heart rate arrives after it.",
      "A run or walk's average pace leaves out the time you were paused, and the Steps achievements appear in the grid.",
      "Behind the scenes: something you log while a sync is running saves straight away, every screen asking for the same data during a sync gets it, and another app's Health Connect copy of a night already stored is no longer added to it.",
      "TrainingAi Preview gains XP, levels and achievements, the trophy case, GPS routes, live chest-strap heart rate, picture-in-picture workouts, the collection and your account history offline.",
    ],
  },
  {
    version: "1.493.0",
    date: "2026-10-19",
    changes: [
      "The readiness breakdown shows each factor's real score. The recovery index shows its score and says it comes from your ring's own recovery reading, and only factors still learning your baseline say \u201cLearning\u201d.",
      "The Activity insight quotes the same score and session count as the Activity page.",
      "From the switch to Oura on, Oura's night replaces a partial ring night for the same day, and the next-session card agrees with the workout when an AI plan is still being prepared.",
      "Oura workouts recorded with live heart rate are kept instead of dropped. Reconnect Oura once to also share SpO\u2082 and heart-health data.",
      "Behind the scenes: one bad Health Connect or Apple Health record no longer blocks every later upload, and TrainingAi Preview now shares this app's formulas and wording rather than keeping its own copies.",
    ],
  },
  {
    version: "1.492.0",
    date: "2026-10-18",
    changes: [
      "Readiness now takes Oura's overnight resting heart rate, HRV, temperature and sleep one by one, instead of waiting on old ring data. Those four show as learning until about 31 Oct, while your normal on Oura data builds.",
      "Training load, walk detection and Body Battery work again from Oura's data, and Oura's full-day steps replace the ring's partial reading for 18 Oct.",
      "Oura's own readiness, sleep and activity scores no longer appear as ours anywhere. The readiness breakdown always shows how our score is built, and VO\u2082 max and vascular age are labelled as Oura's estimates.",
      "The heart-rate card refreshes when you come back to it, and the sleep card shows the same night as TrainingAi Preview.",
      "Behind the scenes: every useful Oura field is now stored, Oura heart rate lands and reports when it can't, and readiness stays visible to the coach and weekly digest after the switch to Oura.",
    ],
  },
  {
    version: "1.491.1",
    date: "2026-10-18",
    changes: [
      "Behind the scenes: connecting Oura now imports everything you share, even when one data type isn't offered.",
    ],
  },
  {
    version: "1.491.0",
    date: "2026-10-18",
    changes: [
      "Every calorie total now counts estimated plan meals the same way as the ring: Home's card, the end-of-day card, the Active Plan card and the logger's \"today after logging\". Calories you type stay as typed.",
      "Workout history stays right across devices: an older edit from the phone can no longer overwrite a newer one, and re-dated bests, exercise renames (including on program screens) and deleted sets now reach the phone.",
      "The lifts from 13 Aug that were really a deload are marked as one, and the Skull Crusher and Preacher Curl bests they hid are back.",
      "While AI is paused, screens say so (\"AI features are paused right now\u2026\") instead of \"try again\" or blaming your input. The Coach says it too if it fails mid-reply.",
      "Today's session length can now be \"No limit\". In the program editor the time limit is an On/Off switch with 5-minute steps.",
      "Workout Review: the summary matches its rows, a budget drop no longer says \"AI\", and the exercise list stays on screen while Accept refreshes it.",
      "Home no longer paints its tiles and then swaps them for a loading skeleton.",
      "Health trends show the right dates around daylight-saving changes, and zone minutes you already have are kept past the heart-rate retention window.",
      "The app no longer opens a picture-in-picture window when you leave the Workout tab with no workout running. This is fully fixed with this release's APK.",
      "Behind the scenes: Oura accounts can now be connected through Oura's own sign-in, ready for the move from the ring's Bluetooth to the Oura service. The server also supports TrainingAi Preview, the native app.",
      "Behind the scenes: every release now takes an encrypted, restore-checked database backup first, and old ring sleep nights that a device pulled are cleaned up.",
    ],
  },
  {
    version: "1.490.1",
    date: "2026-10-14",
    changes: [
      "Behind the scenes: TrainingAi Preview, the native app's test build that installs beside this one, can now sign in. Nothing changes in this app.",
    ],
  },
  {
    version: "1.490.0",
    date: "2026-10-13",
    changes: [
      "Plan meals you haven't logged yet now count in the day's calories as an estimate, drawn as a striped part of the calorie ring and every calorie bar with \"incl. N estimated\". Logging the meal replaces the estimate.",
      "Calorie Crusher and Macro Master now judge each day against that day's own budget, so a few past awards may change.",
      "Workouts fill the time you choose: more sets when there is room, and when time is short the plan drops whole exercises before it trims sets. The effort picker starts at the expected RPE, and only ratings you change move the plan.",
      "1RMs are scored against the bar you actually loaded, with a smoother AMRAP discount, and editing a deload log no longer feeds your 1RM history. Each lift re-bases from its next logged set.",
      "Heart-rate recovery is measured only where the heart-rate data is dense enough to see it, against your own bar. Heart-rate zones use your Cooper test blended with your age, and vigorous minutes start at 60% of heart-rate reserve everywhere.",
      "Training load now produces a score, reading your movement from the best source available, including the ring's motion. Health Connect heart rate only counts in hours as dense as the ring's.",
      "Walks the ring sees are offered afterwards (\"Looks like you walked… Save it?\"), and the ring no longer starts GPS by itself.",
      "The Coach answers questions that need several lookups instead of going quiet, and no longer re-describes a swap you have already answered.",
      "The friends leaderboard counts sessions, not sets, and its week starts at your local Monday midnight.",
      "Behind the scenes: the server is ready for the new native app (its sign-in, Health Connect and Apple Health uploads, and meal tracking). Nothing changes in this app because of it.",
    ],
  },
  {
    version: "1.489.0",
    date: "2026-10-09",
    changes: [
      "One calorie budget everywhere: your resting burn minus your goal's deficit, plus what you burn training and moving. The Goals card shows it as a line instead of a typed Calorie Goal box, and you can still set your own target.",
      "You can log last night's sleep by hand on the Sleep screen, then edit or remove it. A night from the ring always wins over a typed one, and Home's sleep card now shows your bed and wake times.",
      "Heart-health minutes count from moderate effort (about 107 bpm for you) instead of zone 2, and any activity counts, not just cardio sessions. Most of your treadmill walks now count.",
      "Body Battery charges whenever your heart rate is at or below resting + 9 bpm, so calm awake time now recharges it. Past days are re-worked after this release.",
      "Training load now compares your last 7 days with your longer-term load through one formula everywhere, so some past days read a little lower.",
      "Reta: a new card shows how your resting heart rate and HRV respond in the days after each dose.",
      "Health Connect: \"Import more history\" pulls older data when you ask for it, and asks for the history permission only when you tap it.",
      "Health → Body has one Weight Trend card, with the weekly change, the chart and your weight and body-fat goal bars together. The separate Balance tile is gone; its number is the Net figure on the Energy Balance card.",
      "Saved meals show which meals they suit as small icons, and a scanned food keeps its picture and barcode even when it matches one you already saved.",
      "Signing out now syncs your unsent changes first, and warns you if any would be lost. You can also delete your account.",
      "Workouts: session length offers 30, 45, 60 and 90 minutes, the card shows the % of 1RM the rounded bar really is, and \"Full\" now also overrides a single deloaded exercise.",
      "The collection screen and its Home card use the new rules, and cards with nothing to show say what is missing instead of showing a zero.",
      "Fixes: reloading the app no longer trips over its own database, warm tabs paint without a loading skeleton, and the iPhone sign-in groundwork changes nothing about how you sign in on Android.",
    ],
  },
  {
    version: "1.488.0",
    date: "2026-10-06",
    changes: [
      "Quick sessions keep at least two exercises, and on a shorter day only your accessory rests get shorter \u2014 the main lift keeps its full rest.",
      "The session-length estimate no longer counts a rest after your last set or a changeover after your last exercise, which were about 14 minutes that never happened. It now plans with a margin taken from your own pace, so sessions fit more sets in the same time.",
      "Swapping an exercise keeps the slot's role, so the swap no longer quietly changes your prescribed sets and percentages. \"Full\" can now override a whole-session deload.",
      "A daytime nap can no longer replace the real night in your sleep data. Nights already lost this way come back once the history is re-decoded after this release.",
      "Readiness no longer changes when you log the morning check-in, so the score you see on waking is the score for the day.",
      "Home's date has its own line under the header chips, so a sunny day's weather chip no longer cuts it off.",
    ],
  },
  {
    version: "1.487.0",
    date: "2026-10-05",
    changes: [
      "Updates now arrive as weekly releases you approve, rather than every time a change is merged. Nothing on screen changes because of this \u2014 it changes when new versions reach you.",
      "Offline mode keeps its saved copy of the app for a whole release again. It had been throwing that copy away whenever the server restarted, so the first launch after a restart could need the network.",
    ],
  },
  {
    version: "1.486.11",
    date: "2026-09-30",
    changes: [
      "The morning check-in now asks how you compare to NORMAL rather than to yesterday \u2014 same three answers, same order. You said you didn't like comparing to one previous day.",
      "Answers given before today are kept separate from answers given after it, so the change of question cannot quietly distort your own history.",
    ],
  },
  {
    version: "1.486.10",
    date: "2026-09-30",
    changes: [
      "The morning check-in's \"Compared to yesterday\" now opens with \"About the same\" already chosen, so a normal morning is one tap on Save. You asked for this directly.",
      "Tapping the chosen answer again clears it, and closing the sheet with the X still records nothing at all \u2014 those two are how a morning you did not answer stays distinguishable from one where you said things were the same.",
    ],
  },
  {
    version: "1.486.9",
    date: "2026-09-30",
    changes: [
      "AI Build can now base a new program on one you already have. Pick it on the first step beside the name, and the generator sees that program's sessions and exercises and builds something similar \u2014 the server had been able to do this for a month with nothing on screen to ask for it.",
      "Optional: leave it on \"From scratch\" and nothing changes.",
    ],
  },
  {
    version: "1.486.8",
    date: "2026-09-30",
    changes: [
      "Home now tells you when your biomarkers are drifting. The illness radar's quietest band \u2014 the one with no readiness penalty \u2014 has fired twice and had nowhere to appear, so both times it reached you as silence. It is a small line under the score chips naming what moved, not a banner: it carries no instruction and should not read like one.",
    ],
  },
  {
    version: "1.486.7",
    date: "2026-09-30",
    changes: [
      "The Resilience tile on Readiness now tells you WHEN its number is from. It reads the most recent day in the last week that had one, which is not always today \u2014 on 27 September it was showing 22 September's level with nothing saying so.",
      "And when there is no level at all it now says what was seen instead of disappearing: how many of the last seven days had enough daytime wear, beside how many days the model needs. Those two counts sit side by side and nothing claims one caused the other.",
    ],
  },
  {
    version: "1.486.6",
    date: "2026-09-30",
    changes: [
      "The two ⓘ buttons behind your calorie figures had the same name for a screen reader — Nutrition's now says it explains today's calorie budget, and Health's says it explains your energy balance. Nothing on screen looks different.",
    ],
  },
  {
    version: "1.486.5",
    date: "2026-09-30",
    changes: [
      "A meal plan split into training and rest days now shows the right one for today. It was showing the rest-day variant every day, training days included — including the \"Rest day\" label on the card and the lower calorie and carb targets underneath it.",
      "Other days still show the rest-day variant: the app can only work out today's day type from your rotation, and answering it for last Tuesday needs a change on the server side.",
    ],
  },
  {
    version: "1.486.4",
    date: "2026-09-30",
    changes: [
      "Dates now read the same way wherever a screen is showing one particular day: Nutrition and the week-day sheet both say \"Saturday 26 September\", which is what Health \u2192 Day already said. Today and Yesterday still say Today and Yesterday.",
      "A food is now named before its brand everywhere \u2014 \"Rolled oats\", with \"Uncle Tobys\" on the grey line under it, rather than \"Uncle Tobys \u2014 Rolled oats\" in the two search lists. Searching for a food no longer pushes the name you typed off to the right.",
      "And the library's Search tab now shows a food's brand at all, which it had been leaving out while its own Recent tab showed it.",
    ],
  },
  {
    version: "1.486.3",
    date: "2026-09-30",
    changes: [
      "The \u24d8 panel behind your calorie numbers now traces where they come from: your measured resting rate, what gets added for being up and about, and what gets taken back off for the walking that already assumed \u2014 which is the figure your movement is then added to.",
      "It also names your saved daily goal beside today's budget when they disagree, and says which of the numbers on screen is actually measured rather than estimated.",
      "Nothing about how any of it is calculated has changed.",
    ],
  },
  {
    version: "1.486.2",
    date: "2026-09-30",
    changes: [
      "Accessory exercises now stay inside their goal's rep range, so an accessory can no longer be prescribed heavy and low-rep, like 77.5% for 7",
    ],
  },
  {
    version: "1.486.1",
    date: "2026-09-29",
    changes: [
      "The Sleep card now says so when a night's score is based on incomplete data: a quiet \"Partial data\" note, or a clearer one naming what is missing when heart rate or HRV was absent.",
    ],
  },
  {
    version: "1.486.0",
    date: "2026-09-29",
    changes: [
      "Rate a set RPE 9 or 10 and fall short of its reps, and the next set now offers a lighter weight \u2014 one tap fills the dial in. The app already worked this out when it built next week's plan; it just never said so during the session.",
      "It offers and never applies: ignore it and the set is exactly as prescribed. The reason it gives is the same sentence next week's adjustment would have used, so the two can't disagree.",
      "A set you didn't rate suggests nothing, and deload and baseline weeks are left alone.",
    ],
  },
  {
    version: "1.485.2",
    date: "2026-09-29",
    changes: [
      "The \"Exercise detected\" card no longer offers walks and runs picked up by the retired Oura Cloud sync \u2014 that sync is gone and could not add a new one, so the only thing it could still surface was a handful of frozen rows from July.",
      "Detection by your phone's GPS is untouched and still shows the same card: a qualifying walk or run is finalised at the end and waits there for you to review or dismiss it.",
    ],
  },
  {
    version: "1.485.1",
    date: "2026-09-29",
    changes: [
      "Naming an exercise in the program editor now pre-selects a sensible role for it \u2014 Secondary for a compound while the session still has room, Accessory otherwise, and never Primary. Bicep curls no longer arrive prescribed like a main lift. The pill is still yours to change, and a role you have already set is never overwritten.",
    ],
  },
  {
    version: "1.485.0",
    date: "2026-09-29",
    changes: [
      "A food you have saved with a picture now shows it in the diary, instead of the placeholder tile. The pictures were already being stored on the device and nothing ever read them back.",
      "Foods without a picture keep the tile, so the list does not go ragged.",
    ],
  },
  {
    version: "1.484.2",
    date: "2026-09-29",
    changes: [
      "When a heart-rate zone is built on a stand-in rather than on you, the Cardio Hub and the heart-rate profile now say so. A max that fell back to a generic 190 because your age couldn\u2019t be read used to look exactly like a real age estimate.",
      "A resting rate that has never been measured and one that failed to load now say different things \u2014 the first tells you to wear your ring overnight, the second that it should return on its own.",
    ],
  },
  {
    version: "1.484.1",
    date: "2026-09-29",
    changes: [
      "The Heart Rate screen now grades your current rate against your own zones instead of fixed cuts. A reading between 60 and 100 was coloured red and called \u201cNormal\u201d; for your resting and max that is inside Zone 1, so most of a sitting day looked like an alarm.",
      "Until your profile loads the number shows without a grade, rather than being graded by numbers that are not yours.",
    ],
  },
  {
    version: "1.484.0",
    date: "2026-09-29",
    changes: [
      "More \u2192 Details now lists your personal records \u2014 the best estimated one-rep max for every exercise you have logged, each with the day it was set. They were the one thing the app measured and gave you no way to read.",
      "Exercises you no longer train stay in the list, since a best lift does not stop being one when the program changes.",
    ],
  },
  {
    version: "1.483.1",
    date: "2026-09-29",
    changes: [
      "The \u201cWhy this?\u201d screen now separates sore muscles you ticked yourself, which lowered the session score, from ones the app suggested and had already accounted for. Previously both sat on one line, so a muscle could appear as sore beside a recovery figure that had ignored it.",
    ],
  },
  {
    version: "1.483.0",
    date: "2026-09-29",
    changes: [
      "The Readiness screen now plots your resting heart rate and HRV against the nights you took a vial dose, with the baseline stored for each night beside them. It states that the effect was measured to peak two to four days after a dose, so the days after a marker are the ones to read \u2014 not the marker itself.",
      "The card only appears when there is a dose in the last 60 days to annotate, and nothing it shows feeds any score.",
    ],
  },
  {
    version: "1.482.2",
    date: "2026-09-29",
    changes: [
      "Reordering your training phases, applying a workout review, or saving a program from the builder now updates every screen that shows them, instead of only the Config screen you were looking at.",
    ],
  },
  {
    version: "1.482.1",
    date: "2026-09-29",
    changes: [
      "Three settings changes now take effect everywhere immediately instead of leaving a stale copy behind: setting a password, choosing \u201cremind me later\u201d on the goals check-in, and any preference toggle.",
      "The More tab no longer re-requests your profile and seasons every time you switch back to it \u2014 a re-show inside half an hour is now free.",
    ],
  },
  {
    version: "1.482.0",
    date: "2026-09-29",
    changes: [
      "Today\u2019s cardio now has its own card at the top of the Cardio Hub, and it says what actually counts \u2014 \u201c25 min in Zone 2 \u00b7 107\u2013134 bpm\u201d \u2014 with the minutes you have already banked against it, instead of an opaque done-or-not.",
      "A walk can finish the day\u2019s prescribed run. Tapping \u201cWalk it\u201d offers a guided walk or a treadmill walk you just log from a duration chip, and either one marks the day done \u2014 previously only a run could, so no prescribed run had ever been marked done at all.",
      "A walk that completes the day is recorded as a walk, so it no longer counts as a run when the app plans your next quality session or works out your running pace.",
      "A treadmill walk with no heart-rate reading still counts: its logged minutes go toward the target and the day is marked estimated.",
    ],
  },
  {
    version: "1.481.13",
    date: "2026-09-29",
    changes: [
      "Nutrition's energy card now says \"+N earned\" for the calories today's movement added, instead of \"burned\", which the Day screen uses for the whole day's total.",
    ],
  },
  {
    version: "1.481.12",
    date: "2026-09-29",
    changes: [
      "Clock times on the sleep screens now read \u201c11:30 pm\u201d, matching the rest of the app, instead of \u201c11:30 PM\u201d on the sleep timing chart and \u201c11:30pm\u201d in the sleep verdict. A rounding fault that could print a time like \u201c6:60 AM\u201d is gone with it.",
    ],
  },
  {
    version: "1.481.11",
    date: "2026-09-29",
    changes: [
      "A friend request you sent now shows under \u201cSent\u201d as \u201cRequest sent\u201d with a Cancel, instead of appearing as \u201cUnknown\u201d with Accept and Decline buttons that could never work \u2014 only the person who receives a request can accept it. The number on the Manage button also counts only the requests waiting on you.",
    ],
  },
  {
    version: "1.481.10",
    date: "2026-09-29",
    changes: [
      "The 7-day nutrition chart now always shows seven days, with days you didn't log drawn as empty. Its average counts only the days you logged, and today's bar is the one highlighted.",
    ],
  },
  {
    version: "1.481.9",
    date: "2026-09-29",
    changes: [
      "After creating an account, the sign-in screen no longer says \u201cSign in below\u201d. Every new account now waits for approval before it can be used, so it says that instead \u2014 the same sentence the waiting screen shows, rather than advice that sent you to a screen contradicting it.",
    ],
  },
  {
    version: "1.481.8",
    date: "2026-09-29",
    changes: [
      "In an AI-built program, an exercise the generator could not match to one of your progression styles now takes the style the rest of that program uses, instead of being saved with none. Its sets and reps also show on the review screen now — a style the screen had no description for used to leave that line blank, which looked the same as having no style at all.",
    ],
  },
  {
    version: "1.481.7",
    date: "2026-09-29",
    changes: [
      "An exercise you add to a program now starts on a progression style — the one that program already uses — instead of starting on none. A style-less exercise looked normal but was skipped by anything that needed a style: in a deload week one was prescribed its ordinary working weight while the rest of the session lightened correctly. You can still change the style, or clear it, in the picker.",
    ],
  },
  {
    version: "1.481.6",
    date: "2026-09-28",
    changes: [
      "Fixed: Home could crash to a \u201cSomething went wrong\u201d screen shortly after opening, if one of the notifications behind the new \u201cN ready\u201d row changed while the screen was loading \u2014 a failed week-in-review was the reliable way to hit it. Introduced earlier today in v1.481.0; nothing was lost when it happened, but the screen had to be reloaded.",
    ],
  },
  {
    version: "1.481.5",
    date: "2026-09-28",
    changes: [
      "Times in the activity list and activity details now read \"6:40 am\", the same as everywhere else in the app, instead of \"6:40am\".",
    ],
  },
  {
    version: "1.481.4",
    date: "2026-09-29",
    changes: [
      "Fixed: a profile picture that is not really an image — a file that says PNG but is not one — is now refused when you upload it, instead of being saved and then showing as a broken picture.",
    ],
  },
  {
    version: "1.481.3",
    date: "2026-09-29",
    changes: [
      "Security: showing, replacing or deleting the Oura ring key now asks for confirmation in a system dialog, which page scripts cannot answer. Each is still one tap away in the ring console, with a confirm step in front of it.",
      "Security: the ring, scale and chest-strap services will only upload to this app's own address (or your own machine). They previously accepted any address the app asked for, and remembered it across restarts.",
      "Security: your signed-in session and the Oura ring key are no longer included in Google Drive backups or phone-to-phone transfers. A restore onto another device cannot arrive already signed in as you, and you will sign in again after switching phones. Keep your own copy of the ring key.",
    ],
  },
  {
    version: "1.481.2",
    date: "2026-09-29",
    changes: [
      "Security: being invited no longer lets someone else claim your account. Registering with an invited email address used to activate the account straight away, with nothing checking that the person registering could actually read that inbox — so whoever got there first held the password. A new email-and-password account now waits for approval, and signing in with Google clears any password set on it beforehand. Signing in with Google is unaffected: Google has already proved the address, so an invite is honoured there as before.",
    ],
  },
  {
    version: "1.481.1",
    date: "2026-09-28",
    changes: [
      "Fixed: if part of the app failed to download \u2014 a patchy moment on mobile data, say \u2014 you got a \u201cSomething went wrong\u201d screen and had to tap Try again yourself. It now retries once on its own and you usually never see it. If it genuinely cannot load, the screen still appears, so nothing is hidden from you.",
    ],
  },
  {
    version: "1.481.0",
    date: "2026-09-28",
    changes: [
      "Changed: Home no longer stacks notifications above the thing you opened it for. The four \u201cready for you\u201d ones \u2014 an activity to review, the goals check-in, your day in review and your week in review \u2014 now sit behind one row that says how many are waiting; tap it to open them in place. Warnings you should see today, signs of illness and an early deload, still get their own full-width card.",
    ],
  },
  {
    version: "1.480.1",
    date: "2026-09-28",
    changes: [
      "Fixed: on Health → Training, Movement Balance coloured Push, Pull and Legs with the same colours your session calendar uses two cards above — and mapped them to different ones, so the same three words meant two different colours on one screen. The category bars now share a single colour and are told apart by their labels, which is also the only version that stays right if you reorder your sessions.",
    ],
  },
  {
    version: "1.480.0",
    date: "2026-09-28",
    changes: [
      "Changed: the morning check-in no longer asks you to rate your sleep or your recovery. It tells you what it filled in and why \u2014 \u201cSlept 5h10, 1h20 short of your usual. Marked this a poor night.\u201d \u2014 and you only tap if it got it wrong. Your correction is recorded as yours; the app's own guess never is.",
    ],
  },
  {
    version: "1.479.0",
    date: "2026-09-28",
    changes: [
      "New: Home shows what you said about last night's sleep. Under the readiness card you get your own rating \u2014 Great, Good, OK, Poor or Terrible \u2014 with five dots and a \u201cYour rating, not a score\u201d caption, so it can never be mistaken for a number the app worked out. It appears only on a morning you actually rated: leave the sleep question alone in the check-in and nothing is shown.",
    ],
  },
  {
    version: "1.478.7",
    date: "2026-09-28",
    changes: [
      "Changed: Home's Log tiles now fill the row as three even columns, and the Log button sits below the value instead of on top of the icon. A fourth widget wraps to a second line rather than scrolling sideways.",
    ],
  },
  {
    version: "1.478.6",
    date: "2026-09-28",
    changes: [
      "Fixed: when Health couldn't reach the server it described your account instead of the problem \u2014 Burned, BMI, Balance, Resting HR, HRV and SpO\u2082 all read \"No data\", it said you had no activities this week, and it asked you to add your height, age and sex in Profile and to log a body weight you had already logged. Those cards now say they couldn't load.",
    ],
  },
  {
    version: "1.478.5",
    date: "2026-09-28",
    changes: [
      "When your recovery signals are flagged within a few days of an injected dose, the message now names the dose (for example \"Retatrutide 1 mg, 3 days ago\") and says it may be the medication rather than illness. Your scores are not changed.",
    ],
  },
  {
    version: "1.478.4",
    date: "2026-09-28",
    changes: [
      "Fixed (needs the new app version): coming back to the app could show a mostly blank screen until you scrolled. The app now makes the screen re-measure itself as it comes back. If you still see a blank screen, it records which part was stuck so the next fix can target it.",
    ],
  },
  {
    version: "1.478.3",
    date: "2026-09-28",
    changes: [
      "Fixed: finishing a workout could make the app offer you an emergency deload for your next session, because it measured the gap since your last session from the one you had just finished \u2014 reading it as zero hours ago. If you had logged three or more sore muscles, that was enough to trigger it.",
    ],
  },
  {
    version: "1.478.2",
    date: "2026-09-28",
    changes: [
      "Changed: the Start Workout and Continue Workout buttons no longer carry a dumbbell icon, so they match the plain-text buttons used everywhere else in the app.",
    ],
  },
  {
    version: "1.478.1",
    date: "2026-09-28",
    changes: [
      "Fixed: every card on Home was announced to screen readers as a disabled button and took a keyboard tab stop that did nothing \u2014 a side effect of making the sections drag-to-reorder. They are now only announced that way while you are actually rearranging them.",
    ],
  },
  {
    version: "1.478.0",
    date: "2026-09-28",
    changes: [
      "New: opening the app, or coming back to it, now asks your ring for its latest data instead of waiting for the hourly sync. Your sleep, heart rate and steps fill in 10–40 seconds after opening, not on the first screen. It only happens if the ring hasn't synced in the last 10 minutes, so switching apps back and forth costs one sync. Needs the new app version.",
    ],
  },
  {
    version: "1.477.34",
    date: "2026-09-28",
    changes: [
      "The Norwegian 4×4 run now describes its intervals the way the app actually sets them: Zone 4–5, meaning 80–100% of your heart-rate reserve. It used to say 85–95% of max heart rate, which is about 20 bpm below the target it gave you.",
    ],
  },
  {
    version: "1.477.33",
    date: "2026-09-28",
    changes: [
      "Fixed: an exercise added without choosing a role used to become a Main lift, loaded at the heaviest percentage with a to-failure last set. It is now Accessory until you change it, so a movement nobody classified is under-loaded rather than over-loaded. Roles you have already set are not touched.",
    ],
  },
  {
    version: "1.477.32",
    date: "2026-09-28",
    changes: [
      "Fixed: with no connection, editing or deleting a logged exercise \u2014 or deleting a whole session \u2014 said it had saved and then said it had failed, and the change was lost. All three are now saved on the phone straight away and sent when you are back online, the way deleting an activity already worked.",
    ],
  },
  {
    version: "1.477.31",
    date: "2026-09-28",
    changes: [
      "Set cards, AI chat charts and the heart-rate recovery traces now share one colour set that never uses green, amber or red, so a set's colour no longer reads like a verdict on it.",
    ],
  },
  {
    version: "1.477.30",
    date: "2026-09-28",
    changes: [
      "Your own step goal is now the one number everywhere, including the Activity Score and the cardio week. Clear it to go back to the suggested goal. The Activity Score's steps part reads a little higher on days short of 10,000 steps.",
    ],
  },
  {
    version: "1.477.29",
    date: "2026-09-28",
    changes: [
      "Fixed: when Home could not reach the server and had nothing saved yet, the body battery card just disappeared. It now says it could not load, the way the rest of the screen already did.",
    ],
  },
  {
    version: "1.477.28",
    date: "2026-09-28",
    changes: [
      "Fixed: the chest-strap battery on Home read 100 almost all the time, because the coin cell only dips while you are training and recovers by the time you look. It now shows the lowest reading of the last fortnight \u2014 the number that actually tells you whether to change the cell before your next session.",
    ],
  },
  {
    version: "1.477.27",
    date: "2026-09-28",
    changes: [
      "The cardio hub no longer fails to load when your age or resting heart rate cannot be read for a moment. It shows your zones and records that they are based on a stand-in.",
    ],
  },
  {
    version: "1.477.26",
    date: "2026-09-28",
    changes: [
      "An activity saved at the same minute as one the server already had no longer shows twice on this phone.",
      "An activity saved offline at the minute of a deleted one no longer arrives deleted.",
    ],
  },
  {
    version: "1.477.25",
    date: "2026-09-28",
    changes: [
      "A workout's ring heart-rate trace keeps its 15-second detail. A background pass three days later could re-save part of it at 5-minute resolution and delete the finer points.",
    ],
  },
  {
    version: "1.477.24",
    date: "2026-09-27",
    changes: [
      "Changed: a lifted weight now reads the same everywhere \u2014 \"68 kg\" rather than \"68kg\" on some screens and \"68 kg\" on others. Half kilos and 1.25 kg plate steps show exactly, and nothing gains a decimal it did not have.",
    ],
  },
  {
    version: "1.477.23",
    date: "2026-09-27",
    changes: [
      "Fixed: when the app could not reach the server and had nothing saved yet, More and Profile details quietly dropped your name, your readings and your tests \u2014 so it read like a brand-new account rather than a connection problem. Each now says it could not load.",
    ],
  },
  {
    version: "1.477.22",
    date: "2026-09-28",
    changes: [
      "Fixed: a program or progression style you deleted stayed on your phone, and offline the Workout screen could open a program you had already deleted. Deletions now reach the phone on the next sync.",
    ],
  },
  {
    version: "1.477.21",
    date: "2026-09-28",
    changes: [
      "Fixed: when a whole session was deloaded, choosing Full changed nothing, and sets done at full weight still counted as a deload and could not set a PR. Full now puts each exercise back to your program's own weights and sets, and those sets count.",
    ],
  },
  {
    version: "1.477.20",
    date: "2026-09-28",
    changes: [
      "Fixed: a deload week left an exercise at its full working weight when it had no progression style set — Skull Crusher came up at 3 × 30 kg beside four lifts at 52%. Every exercise in the session is lightened now.",
    ],
  },
  {
    version: "1.477.19",
    date: "2026-09-28",
    changes: [
      "Fixed: the same moment read \"6:40 AM\" on Home's timeline, \"6:40am\" on a day's workout card and \"6:40 am\" on the activity list. All three, and the Body Battery card's time axis, now read \"6:40 am\".",
    ],
  },
  {
    version: "1.477.18",
    date: "2026-09-27",
    changes: [
      "Fixed: on screens opened from a tab \u2014 a night's sleep detail, for instance \u2014 cards scrolled up under the clock with nothing behind them. They now get the same gradient the main tabs have had, fading in as you scroll.",
    ],
  },
  {
    version: "1.477.17",
    date: "2026-09-27",
    changes: [
      "Fixed: pressing back during an interval walk threw the walk away without asking, however long you had been walking. It now asks \u2014 save it to your history, discard it, or keep walking. A walk under a minute still just offers to discard, as before.",
    ],
  },
  {
    version: "1.477.16",
    date: "2026-09-27",
    changes: [
      "Fixed: a chin-up on a day's workout card read \"0kg\", as if you had lifted nothing. Bodyweight lifts now read \"BW\", and \"BW +10kg\" when you add weight.",
    ],
  },
  {
    version: "1.477.15",
    date: "2026-09-27",
    changes: [
      "Fixed: Home's streak allowed a fixed two rest days, so if you train on a fixed weekly pattern with a longer gap \u2014 Monday and Tuesday, say \u2014 Home broke your streak while the achievements page kept it. Home now reads your schedule the same way, and the two agree.",
    ],
  },
  {
    version: "1.477.14",
    date: "2026-09-27",
    changes: [
      "Changed: when you build a meal plan step by step, \"Use my saved meals\" now starts switched on if you have saved meals \u2014 so a plan is built around food you already cook, with your real macros. It stays off when your library is empty, where it would change nothing.",
    ],
  },
  {
    version: "1.477.13",
    date: "2026-09-27",
    changes: [
      "Fixed: on a day's workout card, a long exercise name was cut exactly where it stops being recognisable \u2014 \"Chest-Supported Dumbb\u2026\". It wraps to a second line now.",
    ],
  },
  {
    version: "1.477.12",
    date: "2026-09-27",
    changes: [
      "Fixed: the movement line under your calorie bar said \"205 workouts \u00b7 32 steps\" when both numbers were calories. It now says \"205 kcal workouts \u00b7 32 kcal steps\".",
      "Fixed: a day under your target read \"-1,694 deficit\" \u2014 the minus and the word both meant the same thing. It reads \"1,694 deficit\".",
    ],
  },
  {
    version: "1.477.11",
    date: "2026-09-27",
    changes: [
      "Fixed: when your weekly stats fail to load, the card now says so and offers a retry. It used to show its loading shimmer forever \u2014 until the app was killed \u2014 because a failed request looked exactly like one that had not finished.",
    ],
  },
  {
    version: "1.477.10",
    date: "2026-09-27",
    changes: [
      "Fixed: the session card showed the word \"Dumbbell\" where its icon belongs, in text twice the size of the session name. It draws the icon now, so the session you are choosing is the biggest thing on the card.",
      "Changed: the card says \"Last done 9 days ago\" rather than \"9 days ago\", which read as when the session was next due.",
      "Fixed: the recovery chips no longer look cut off against the RECOVERY label \u2014 they fade as they scroll past it.",
    ],
  },
  {
    version: "1.477.9",
    date: "2026-09-27",
    changes: [
      "Changed: a brisk walk now earns active minutes. The daily zone-minutes goal is the World Health Organization's moderate-activity target, but it was only counting minutes above 134 bpm \u2014 which is where vigorous effort begins, not moderate. The floor is now 108 bpm. Past days are re-scored, and the effect is smaller than it sounds: days meeting the goal go from 1 to 3 in the last month.",
    ],
  },
  {
    version: "1.477.8",
    date: "2026-09-27",
    changes: [
      "Changed: an afternoon that is only part-eaten no longer reads as a mistake. The energy-balance number stops turning red before the day is over; the verdict beside it still carries its colour, where \"so far\" says what it means.",
      "Changed: a supplement you have taken is no longer crossed out, which read as cancelled. The green tick says it, and the row is simply dimmed.",
    ],
  },
  {
    version: "1.477.7",
    date: "2026-09-27",
    changes: [
      "Fixed: when the AI coach cannot be reached, the workout screen now shows your program's own numbers instead of sitting on \u201CPreparing your AI workout\u2026\u201D for half a minute and then giving up. The fallback plan was already being built \u2014 nothing was showing it to you. Your coach is tried again a few hours later.",
    ],
  },
  {
    version: "1.477.6",
    date: "2026-09-27",
    changes: [
      "Fixed: a brand-new account is no longer told things that are not true. Home announced a week in review for a week with nothing in it, Body Battery read \"Good\" and 50 with nothing behind it, and the week strip called every past day a rest day before you had a program. All three now say plainly that there is nothing yet.",
    ],
  },
  {
    version: "1.477.5",
    date: "2026-09-27",
    changes: [
      "Fixed: the workout list now says when its numbers are not today's. Offline, or before it has refreshed, the heading carries \"From 26 Sept\" \u2014 or \"Base program\" when it is reading your program rather than a plan \u2014 instead of presenting an older day's sets as today's recommendation.",
    ],
  },
  {
    version: "1.477.4",
    date: "2026-09-27",
    changes: [
      "Fixed: the keyboard no longer covers the button you are reaching for. Sheets now shrink to make room for it instead of keeping a height that no longer fits, and every number field's Enter key says \"done\" and closes the keyboard.",
    ],
  },
  {
    version: "1.477.2",
    date: "2026-09-27",
    changes: [
      "Changed: the smallest text on the workout screens is legible again. Five labels read mid-set \u2014 the set-type caption, the rest/set clock labels and the 1RM caption \u2014 were set at 9 and 10 pixels; they are now 11, which is the app's new floor for small text.",
    ],
  },
  {
    version: "1.477.1",
    date: "2026-09-27",
    changes: [
      "Fixed: a sleep or nap under an hour showed as \"0h\" on the day timeline, with the minutes thrown away. It reads \"45m\" now.",
      "Durations read the same everywhere \u2014 \"55 min\" rather than \"55m\" on some screens. A whole hour now prints as \"7h 00m\".",
      "Big numbers get their commas back: your steps tile, the calories line on Home and the XP total on More all had a few that did not.",
    ],
  },
  {
    version: "1.477.0",
    date: "2026-09-27",
    changes: [
      "Fixed: three rows in the Sleep score breakdown showed their internal names \u2014 \u201chrv\u201d, \u201chr\u201d and \u201cschedule\u201d \u2014 in lowercase, with nothing to tap. They now read HRV, Heart rate and Sleep schedule, and each opens an explanation like the other seven.",
      "Fixed: the morning check-in row on Readiness read correctly but did nothing when tapped. It now opens an explanation too.",
    ],
  },
  {
    version: "1.476.0",
    date: "2026-09-27",
    changes: [
      "Fixed: your best streak read lower than your current one, which is impossible. Home counted the days your streak has run and the profile counted the sessions in it, and both were labelled \u201cstreak\u201d \u2014 111 against 49 for the same history. Everything now counts days, the way the card and the streak badges always said.",
      "Changed: a streak survives two rest days for everyone, and more than two if your own schedule has a longer gap in it \u2014 training Monday and Tuesday no longer breaks your streak every week.",
    ],
  },
  {
    version: "1.475.0",
    date: "2026-09-26",
    changes: [
      "Changed: Workout Review now answers straight away instead of waiting on the AI. It works out what to trim the same way your workout prescription already does, so the two can no longer suggest different things about the same session. The only thing lost is the written sentence explaining each dropped exercise.",
    ],
  },
  {
    version: "1.474.1",
    date: "2026-09-26",
    changes: [
      "Fixed: the white circle in the corner of the collection card was the moon, not a button. It has moved out of the corner and dimmed, and the \"+N more\" count beside it no longer looks like something to tap.",
      "The Coach button is back to its plain circle. The label added earlier today was a mistake — it was put there to answer a question about a different button entirely.",
    ],
  },
  {
    version: "1.474.0",
    date: "2026-09-26",
    changes: [
      "Added: scanning the barcode of something you have scanned before now finds it in your own saved foods, instantly and with no signal at all. Every re-scan used to be a fresh lookup against the food database, which meant waiting for it and getting nothing offline.",
      "Fixed: a scanned barcode is now actually saved with the food. It never had been \u2014 the product code was read, used once and thrown away, so nothing you had scanned could be recognised again.",
    ],
  },
  {
    version: "1.473.0",
    date: "2026-09-26",
    changes: [
      "New: the grid button on Home actually rearranges your widgets now. Tap it and each section grows a grip on its left — drag that to move the section, and the new order is kept.",
    ],
  },
  {
    version: "1.472.0",
    date: "2026-09-26",
    changes: [
      "Fixed: when the AI coach cannot be reached, your workout now comes up straight away with your program's own sets and reps. It used to sit on \"Preparing your AI workout…\" for about half a minute and then show you those same numbers anyway.",
    ],
  },
  {
    version: "1.471.0",
    date: "2026-09-26",
    changes: [
      "Changed: your week in review is written by the app now rather than by the AI, so it opens straight away instead of waiting on a model, and once you have looked at it once it still opens with no signal.",
      "Fixed: the recap called a week your \"first week of data\" whenever the week before it logged no weight — a deload or a run-only week read as if you had no history.",
    ],
  },
  {
    version: "1.470.1",
    date: "2026-09-26",
    changes: [
      "Fixed: the cat pen on Home was drawing your twelve biggest cats in one row, so they overlapped and the name tags cut each other off. It now shows a mix of sizes, as many as actually fit, and names only the rarest few.",
      "Fixed: the Coach button sat on top of the last row of Home and nothing could be scrolled clear of it. It also says \"Coach\" now, instead of being an unlabelled white circle.",
    ],
  },
  {
    version: "1.470.0",
    date: "2026-09-26",
    changes: [
      "New: the Home sleep card now tells you what the app filled in for last night — quietly when it was an ordinary night, and with the numbers first when it was not. If it has it wrong, \"That's wrong\" takes you straight to the check-in.",
    ],
  },
  {
    version: "1.469.1",
    date: "2026-09-26",
    changes: [
      "Fixed: health alerts and the daily workout reminder could never appear on your phone. Both were being sent to a notification channel Android had never been told about, so it dropped them without a word.",
    ],
  },
  {
    version: "1.469.0",
    date: "2026-09-26",
    changes: [
      "Changed: your sleep cats are now Mages, with wizard hats, moon staffs and star robes as they grow.",
      "Cats flick an ear every so often, as well as swishing their tails and blinking.",
    ],
  },
  {
    version: "1.468.1",
    date: "2026-09-26",
    changes: [
      "Faster: switching tabs no longer makes the day's heart-rate chart redraw itself behind the screen you just left.",
    ],
  },
  {
    version: "1.468.0",
    date: "2026-09-26",
    changes: [
      "New: every cat has its own name, shown on a little tag in the Home pen. When cats merge, the new one takes a name blended from theirs, and if it ever breaks apart, the same cats come back with their own names.",
      "New: the smallest cats walk at the front and the bigger ones further back and higher, so your best cats stand out.",
      "New: the Collection card warns you by name when skipping today would cost a cat, and tells you who wandered off and when. The Collection screen lists every cat, the day it arrived and who it was made from.",
    ],
  },
  {
    version: "1.467.0",
    date: "2026-09-26",
    changes: [
      "New: the Collection card on Home is now a little meadow where every cat you hold wanders about, swishing its tail and blinking. Bigger cats are bigger, and anything past twelve shows as \"+N more\".",
      "New art: every class now has a sixth, mythic tier, and each tier has a rare shiny colouring, ready for when the collection rules add them.",
    ],
  },
  {
    version: "1.466.0",
    date: "2026-09-26",
    changes: [
      "New: your collection cats are drawn now. Workouts raise an armoured Tank, steps a hooded Ranger and sleep a haloed Cleric, and each tier adds gear. If a picture ever fails to load, the old emoji stands in.",
    ],
  },
  {
    version: "1.465.67",
    date: "2026-09-26",
    changes: [
      "Fixed: ticking a second supplement while the first one was still saving did nothing at all. Each row now waits only on its own save.",
      "Fixed: avatar initials took the first two letters of your name, so \"Test User\" showed TE instead of TU.",
      "Fixed: a workout with one exercise read \"1 exercises\" on the day timeline.",
      "Fixed: lifetime volume on More read \"13.0T\", which is the symbol for teslas — it now reads \"13.0 t\".",
      "The tab bar, More rows, Nutrition's date arrows and several other daily controls now respond to a press instead of leaving a stuck highlight behind.",
    ],
  },
  {
    version: "1.465.66",
    date: "2026-09-26",
    changes: [
      "Faster: changing a session's length no longer rebuilds the plan from scratch. Picking a shorter or longer workout used to wait about 30 seconds while the AI was asked again; it now re-fits the plan you already have, which is instant and gives back exactly the sets it took away when you switch back.",
    ],
  },
  {
    version: "1.465.65",
    date: "2026-09-26",
    changes: [
      "Changed: the prescribed run card now shows its reason straight away and keeps it, instead of replacing it a moment later with an AI rewording of the same thing. One less thing to load, and it works with no signal.",
    ],
  },
  {
    version: "1.465.64",
    date: "2026-09-26",
    changes: [
      "Describing a food now shows the foods and meals you have already saved before asking the AI to estimate it — so a food you log often comes back with its real macros, instantly, and works with no signal.",
      "Correcting only the portion in the review sheet — \"it was 300g\" — now rescales on the phone instead of asking the AI to redo the whole estimate. Anything else you type still goes to the AI.",
    ],
  },
  {
    version: "1.465.63",
    date: "2026-09-26",
    changes: [
      "Switching to the Health tab no longer redraws its five trend charts from scratch each time. They only redraw when their numbers have actually changed, which takes work off the tab switch itself.",
    ],
  },
  {
    version: "1.465.62",
    date: "2026-09-25",
    changes: [
      "Fixed: swiping a food log or a saved meal and tapping Delete straight away now opens the confirmation on the first press, instead of needing a second tap once the row had finished sliding.",
    ],
  },
  {
    version: "1.465.61",
    date: "2026-09-25",
    changes: [
      "Fixed: picking a type under \"Other activity\" on the Cardio hub did nothing — it now opens the activity screen, and one back returns to the hub.",
      "Fixed: \"Leave\" on the \"Leave workout?\" prompt now actually leaves the workout screen instead of closing the prompt and staying put. Same for leaving a guided walk or an activity.",
    ],
  },
  {
    version: "1.465.60",
    date: "2026-09-25",
    changes: [
      "The heart-rate trace on the just-finished-activity screen is kept, so it reappears instantly instead of being re-fetched, and entering a treadmill distance no longer requests it a second time.",
      "Your dietary restrictions are remembered between meal-plan setups rather than re-downloaded each time.",
    ],
  },
  {
    version: "1.465.59",
    date: "2026-09-25",
    changes: [
      "Scanning a meal label with no signal now finds meals saved on your other devices, instead of only the ones this phone has stored. The first scan after opening the app also stops re-downloading your meal types.",
    ],
  },
  {
    version: "1.465.58",
    date: "2026-09-25",
    changes: [
      "The \"Warm up complete\" green on the warmup screen now matches the green the next screen uses for the same thing, instead of being a slightly different shade.",
    ],
  },
  {
    version: "1.465.57",
    date: "2026-09-25",
    changes: [
      "On the Nutrition screen, \"kcal left\" now updates on its own after you log or delete a food, instead of holding the old number until you switch tabs and come back.",
    ],
  },
  {
    version: "1.465.56",
    date: "2026-09-25",
    changes: [
      "On the Health screen, the ring around your readiness score now sweeps to its new position as the number counts up, instead of jumping there first.",
    ],
  },
  {
    version: "1.465.55",
    date: "2026-09-25",
    changes: [
      "The Nutrition screen stops re-downloading your calorie and macro targets every time you open it. Editing them still updates everywhere immediately \u2014 it just no longer asks the server for numbers it already has.",
    ],
  },
  {
    version: "1.465.54",
    date: "2026-09-25",
    changes: [
      "Ticking a supplement now shows the tick straight away. It used to wait for the save to finish, which is instant most of the time but can take much longer if the app happens to be syncing \u2014 so the tap looked like it had not registered.",
    ],
  },
  {
    version: "1.465.53",
    date: "2026-09-25",
    changes: [
      "Opening the meal-type list \u2014 when logging food, assigning a meal, or reviewing a plan \u2014 no longer re-downloads it every time. It is the same list; it just stops asking for it again when it already has a recent copy.",
    ],
  },
  {
    version: "1.465.52",
    date: "2026-09-25",
    changes: [
      "The muscle map now comes with a key, and its lightest shades are brighter. A muscle you had barely trained this week was almost the same colour as one you had not trained at all, so the map under-reported the very muscles it is there to flag.",
    ],
  },
  {
    version: "1.465.51",
    date: "2026-09-25",
    changes: [
      "Every screen that shows your heart-rate zones \u2014 the Cardio hub, Baselines, the guided walk, and the zone bands during a workout \u2014 now asks the database for the three numbers it needs instead of downloading ninety days of raw heart rate and working them out on the phone. Same numbers, less waiting, and it no longer competes with logging a set for the same database connections.",
    ],
  },
  {
    version: "1.465.50",
    date: "2026-09-25",
    changes: [
      "On the workout screen, a finished warmup set and the finished \u201cReady\u201d bar above it were two slightly different greens for the same thing. They match now.",
    ],
  },
  {
    version: "1.465.49",
    date: "2026-09-25",
    changes: [
      "When several changes fail to sync, the card listing them now has a single \u201cRetry all\u201d instead of making you tap Retry on each one. It also tells you honestly if only some of them went through.",
    ],
  },
  {
    version: "1.465.48",
    date: "2026-09-25",
    changes: [
      "The AI Coach now follows the same writing rules as every other part of the app that talks about your numbers: quote what it was given rather than recomputing it, metric units only, and no calling anything \u201cperfect\u201d. It was the one place that streams free text about your own data without them \u2014 which is exactly how you previously got advice in Fahrenheit and a score of 80 described as perfect.",
    ],
  },
  {
    version: "1.465.47",
    date: "2026-09-25",
    changes: [
      "Today's Timeline on Home now tells you when it could not load, instead of simply not being there \u2014 a failed load and a genuinely empty day looked identical.",
      "The Oura card under More shows when the ring last synced straight away rather than after a pause, and a friend's profile opens from what is already on the phone instead of a spinner. A profile you cannot see now says why.",
      "Cloning a phase set twice by double-tapping made two copies; it now makes one. Tapping Refresh on an AI insight repeatedly no longer spends the day's allowance on one card.",
    ],
  },
  {
    version: "1.465.46",
    date: "2026-09-25",
    changes: [
      "Your readiness score has a \u201cyesterday\u2019s activity\u201d part, and on days you trained it was quietly counting that morning\u2019s session as part of yesterday. It now looks at the seven days ending yesterday, as the name says. Expect the score to move by about a point on some days and not at all on most \u2014 it is a correction, not a re-scoring, and nothing in your history is rewritten.",
    ],
  },
  {
    version: "1.465.45",
    date: "2026-09-25",
    changes: [
      "Reminders are now timed by the timezone on your profile. Meal, supplement and workout reminders were working out both \"has today's one already gone out\" and \"what moment is 8am\" from two different clocks \u2014 one fixed to Brisbane, one following whatever zone the phone was set to. In Brisbane with a Brisbane phone the two agree and everything was correct; anywhere else they did not, so a reminder could fire at the wrong hour, repeat, or be skipped for the day.",
    ],
  },
  {
    version: "1.465.44",
    date: "2026-09-25",
    changes: [
      "Meal reminders now read what is on your phone rather than what has reached the server, so a meal you logged offline stops reminding you straight away instead of nagging until the next sync. Two more network requests gone from every app open and resume.",
    ],
  },
  {
    version: "1.465.43",
    date: "2026-09-25",
    changes: [
      "The app can now suggest an early deload week when your readiness is low and your training load is high at the same time. It always could in principle \u2014 but the check only ran for programs on the older automatic periodization setting, and your last three programs have all used the AI-driven one, so in 118 logged sessions it had never once been able to fire. It now runs for both. Nothing deloads on its own: it puts the suggestion in front of you with the two numbers behind it, and waits for you to accept.",
    ],
  },
  {
    version: "1.465.42",
    date: "2026-09-25",
    changes: [
      "Supplement reminders are now worked out from what is on your phone rather than from what has reached the server. If you added or stopped a supplement while offline, the reminder could be wrong until the next sync \u2014 it now matches what you actually have straight away. It also drops two network requests from every app open and every resume.",
    ],
  },
  {
    version: "1.465.41",
    date: "2026-09-25",
    changes: [
      "Your body-fat reading is now compared against the height it was actually measured at, so the DEXA calibration is fitted like for like. Body composition is worked out once when the scale reading arrives, using your profile at that moment \u2014 so when your height was corrected from 160 cm to 158 cm, every earlier reading was still a 160 cm number while the calibration was being fitted to it live. Expect the displayed body fat to drop by about a point: that is the correction, not a new problem. Your stored history is untouched.",
    ],
  },
  {
    version: "1.465.40",
    date: "2026-09-25",
    changes: [
      "The app no longer freezes up in low reception. It could tell whether your phone had a signal, but not whether anything was actually getting through \u2014 so somewhere with bad reception it kept believing it was online, waited forever for answers that were never coming, and sat on loading spinners instead of showing what it had already saved. The worst of it was the workout screen, where you could not start a session at all. It now notices when answers have stopped arriving and shows you your saved data instead of a spinner, and the offline notice appears when things genuinely are not getting through rather than only when the signal has gone completely. Slow requests are never cancelled \u2014 on a weak connection your data still arrives, it just tells you honestly that the connection is struggling while you wait.",
    ],
  },
  {
    version: "1.465.39",
    date: "2026-09-25",
    changes: [
      "The two workout time figures now say which time they mean. The estimate on the prescription card is working time \u2014 it already excludes your warm-up \u2014 so on a 60-minute session it reads about 51, which is a full session rather than one nine minutes short. It now says \"of work\". The figure on the finished-workout screen is the whole session including the warm-up, and its tile now says \"Total time\". Both numbers were always right; neither said what it was counting, and side by side they looked like one was short.",
    ],
  },
  {
    version: "1.465.38",
    date: "2026-09-24",
    changes: [
      "Switching tabs no longer blanks the screen. The panel you were leaving was hidden in the same instant the new one appeared, but the new one then faded in from nothing \u2014 so for about a tenth of a second every switch showed neither, just the background. The fade is gone and the new tab is drawn straight away. This is the flicker, not the lag: the tab switch is still doing too much work behind the scenes, and that is being worked on separately.",
    ],
  },
  {
    version: "1.465.37",
    date: "2026-09-24",
    changes: [
      "Thirteen screens worked out the date, the month or the time of day from the phone's clock instead of your timezone. The readiness and activity screens asked for the wrong day's AI insight, the calendar could look up the wrong month around a month boundary, and a logged meal could land in the wrong part of the day. None of this was visible while the phone sat in Brisbane, which is why it lasted; it is now wrong nowhere rather than right in one place.",
    ],
  },
  {
    version: "1.465.36",
    date: "2026-09-24",
    changes: [
      "A walk whose strap starts reporting your cadence late no longer records a fraction of your steps as though it were the whole walk. One treadmill walk logged 584 steps where a normal one logs around 3,000, because the strap only picked up the last eight minutes \u2014 and the pace looked completely normal, because it was averaged over just those eight minutes. When the cadence reading covers less than half the walk, the step count is now left out rather than quietly counted short.",
    ],
  },
  {
    version: "1.465.35",
    date: "2026-09-24",
    changes: [
      "Your dietary restrictions can no longer be wiped by opening the meal-plan setup. If the request that loads them failed, the screen started from a blank list and then saved that blank list over the top \u2014 erasing every allergy and intolerance, and building the plan without them. It now says the list could not load, leaves your saved ones alone, and only saves when you have actually changed something.",
    ],
  },
  {
    version: "1.465.34",
    date: "2026-09-24",
    changes: [
      "Ending a guided walk early now records what you actually walked. It used to save the whole planned session \u2014 a walk you stopped 27 seconds in went into your history as 40 minutes and 133 calories, and the calories are worked out from the duration, so a made-up duration meant made-up calories every time.",
      "Stopping in the first minute now offers to discard the walk instead, in the same dialog rather than a second one. And the three ways out of a walk no longer all claim the same thing: leaving by the back gesture or the tab bar keeps nothing, and now says so rather than telling you it will stop the walk early.",
    ],
  },
  {
    version: "1.465.33",
    date: "2026-09-24",
    changes: [
      "Your collection now has a row in the More tab. It was only reachable through its Home card, and that card is off until you turn it on \u2014 so on a fresh install the screen existed with no way to open it. Home is unchanged: the card is still off by default.",
    ],
  },
  {
    version: "1.465.32",
    date: "2026-09-24",
    changes: [
      "Your supplement doses keep the time you logged them and the strength you actually took. Every sync quietly wiped both off each tick, and because the app rebuilds a dose from whatever it has, history started re-doing the sums against whichever vial is current instead of the one you used at the time \u2014 which is exactly what the frozen dose is there to prevent. Most ticks will fill themselves back in on the next sync, because the server still had the real values and simply was not sending them. Any dose that got re-saved while the values were missing kept the wrong vial, and those cannot be recovered.",
      "Your recent foods are in the right order again when you are offline. The list sorts by when each food was last updated, and the app was reading a field the server has never had \u2014 so it stored the word \"undefined\", which sorts above every real date and pinned a block of arbitrary foods to the top.",
      "Deloaded sets stop being un-marked behind your back. A set logged as a deload was being reset to \"not a deload\" on the next sync, which has been happening for months.",
    ],
  },
  {
    version: "1.465.31",
    date: "2026-09-24",
    changes: [
      "Applying a goal recommendation now checks that each change actually saved. It used to say \"Goals updated\" and tick the recommendation off whatever the server answered, so a refused save left the recommendation marked as applied while your targets kept their old values \u2014 which is what happened to the 14 September suggestion. If a save is refused now, the sheet stays open, tells you which goals did not save, and leaves the recommendation unapplied so you can try again.",
    ],
  },
  {
    version: "1.465.30",
    date: "2026-09-24",
    changes: [
      "A long daytime rest can no longer be graded as last night. Any sleep over four hours counted as a night wherever it fell on the clock, and five parts of the app disagreed about which one to use when a day had two — so on 23 September your afternoon rest was scored instead of your actual night, giving a sleep score of 42 where the night deserved about 76, and a readiness of 44 built on top of that. They all use one rule now: the longest window on a day is that day's night.",
      "Your Body Battery was flat that day for the same reason — it started counting from the end of the afternoon rest, so it saw 2 of the ring's 203 heart-rate readings. It now refuses to save a day that recorded no movement at all over one that did.",
      "23 September and 27 August keep their old scores for now. Recalculating days you have already seen is a change to your stored history, so it needs your say-so first.",
    ],
  },
  {
    version: "1.465.29",
    date: "2026-09-24",
    changes: [
      "Home no longer says \"Sleep: OK\" under your mood card. That was not something you told it — the check-in stopped asking about sleep quality back in June, and the app has been filling the blank with the same word ever since and showing it back to you as your own answer. It is gone rather than replaced; whether your morning sleep rating belongs there instead is a question for you.",
      "The nutrition goal recommendations no longer feed that same made-up value to the model. It still gets your measured sleep hours and your real energy rating, which are both genuine.",
    ],
  },
  {
    version: "1.465.28",
    date: "2026-09-24",
    changes: [
      "Exercise pictures no longer come up broken. An exercise the generator made only a still frame for — no animation — showed a broken-image icon in the workout screen and the warm-up list, because those pictures are behind your sign-in and the image pipeline was fetching them without it. Animated ones were unaffected, which is why it looked random.",
      "Uploading a style reference in the admin tools now checks what the file actually is instead of trusting its name, and says so plainly if it is something that cannot be shown — a photo straight from the phone camera, for instance.",
    ],
  },
  {
    version: "1.465.27",
    date: "2026-09-24",
    changes: [
      "The morning check-in card is now called \"Exercise Readiness\" everywhere you choose it, not just on the card itself. The widget picker, its colour swatch and the restore list all said \"Readiness\", which is the name of the readiness score in the chip row above it \u2014 two different numbers sharing one name in the one place you pick between them.",
    ],
  },
  {
    version: "1.465.26",
    date: "2026-09-24",
    changes: [
      "The Body Battery is no longer a countdown. It was losing about 48 points a day and finishing at zero on two thirds of days, because drain ran three times faster than charge and charging faded away as your heart rate climbed toward the rest ceiling — so hours of genuine rest stored almost nothing. Replayed over 66 days of your own history it now ends the day around 59 instead of 13, and no day finishes at zero, with the day-to-day spread unchanged so it still tells days apart.",
      "These numbers are provisional on purpose. Your dose changed on 13 September, so an honest re-fit cannot happen until early October; the re-sweep is queued and is a single dial. Days already recorded keep their old scores — nothing you look at reads them.",
    ],
  },
  {
    version: "1.465.25",
    date: "2026-09-24",
    changes: [
      "The Nutrition tab no longer flashes a grey placeholder where the meal plan would be every time you open it. If you have no plan, that is a settled answer and the tab now knows it, instead of re-asking on every visit.",
    ],
  },
  {
    version: "1.465.24",
    date: "2026-09-24",
    changes: [
      "Leaving the Workout tab after you have finished the day's workout no longer asks \u201cLeave workout? Your workout is in progress\u201d. Reopening the app quietly put a completed session back into an in-progress state, so every tab tap raised the warning \u2014 and answering Leave reset a workout that was already saved.",
    ],
  },
  {
    version: "1.465.23",
    date: "2026-09-24",
    changes: [
      "A food you delete can no longer come back. If you deleted something within a few seconds of logging it, a refresh that had already started could bring it back and leave it there \u2014 still showing in the day's list, still counting toward your intake, and never syncing again. The same gap existed for supplements and their logs, injuries, mood, body metrics, fitness tests, prescribed runs and daily check-ins; all nine are fixed.",
    ],
  },
  {
    version: "1.465.22",
    date: "2026-09-23",
    changes: [
      "The \u201cDownload Android App\u201d banner is gone from Home. The app you are using is the Android app, and the download link is still on More \u2192 About if you need it.",
      "The widget picker now says Energy Balance is an alternative to the Nutrition card rather than an extra one \u2014 they answer the same question, and having both on has shown two different \u201cleft\u201d figures before.",
    ],
  },
  {
    version: "1.465.21",
    date: "2026-09-23",
    changes: [
      "Switching between Profile and Friends on the More tab now fades across and starts at the top, instead of cutting straight over and keeping the other view\u2019s scroll position.",
    ],
  },
  {
    version: "1.465.20",
    date: "2026-09-23",
    changes: [
      "Opening a friend\u2019s profile, the coach, the collection and the register screen now slide in the way every other screen does. Opening a profile from Friends was the odd one \u2014 it appeared instantly and then slid away when you went back.",
    ],
  },
  {
    version: "1.465.19",
    date: "2026-09-23",
    changes: [
      "The end-of-day review should now open the first time you tap \u201creview your day\u201d in a session. It previously needed the Nutrition tab to have been opened once already, so the first tap of the day often did nothing.",
    ],
  },
  {
    version: "1.465.18",
    date: "2026-09-23",
    changes: [
      "Choosing a rest day now refreshes your next-session recommendation once the choice reaches the server, instead of leaving the old suggestion in place until it expired on its own.",
    ],
  },
  {
    version: "1.465.17",
    date: "2026-09-23",
    changes: [
      "The Oura BLE admin console no longer ties up the server while it loads. It worked out the calendar day separately for every raw sample \u2014 nearly 59,000 of them in the default window \u2014 which stopped the app answering anything else for the best part of a second, and around three seconds over a fortnight's window. It now does that once a minute instead of once a sample, for the same result.",
    ],
  },
  {
    version: "1.465.16",
    date: "2026-09-23",
    changes: [
      "Morning check-ins, the end-of-day review, readiness quick-logs and saved activities now refresh what the app works out from them once the entry reaches the server \u2014 your readiness, next session and health trends could previously keep showing the pre-save figures until they expired on their own.",
    ],
  },
  {
    version: "1.465.15",
    date: "2026-09-23",
    changes: [
      "Your recommended fat and carb targets now match the figures every other screen works out. Two formulas disagreed: the baseline set fat at 25% of your calorie budget, then the recommendation raised it to a 0.6 g per kg floor \u2014 so the suggestion sheet and the rest of the app could quote different numbers for the same profile. The floor is now part of the baseline, so there is one answer. If you are cutting, this can move fat up a few grams and carbs down to match.",
    ],
  },
  {
    version: "1.465.14",
    date: "2026-09-23",
    changes: [
      "Logging a weight now refreshes the screens that use it straight away. It cleared almost nothing before, so your calorie budget, day log and health trends could keep showing the old figure until they happened to expire on their own.",
    ],
  },
  {
    version: "1.465.13",
    date: "2026-09-23",
    changes: [
      "Every on/off switch in the app now tells a screen reader what it controls. Seventeen of them \u2014 in Settings, supplements, meal types, goal suggestions and the workout builder \u2014 were announced as just \"switch, on\", because the label beside them was only visible, never spoken.",
    ],
  },
  {
    version: "1.465.12",
    date: "2026-09-23",
    changes: [
      "Sleep times now follow your profile's timezone rather than the phone's. The Sleep screen's bedtime consistency was worked out in whatever zone the handset was set to, and the bedtime and wake charts always assumed Brisbane \u2014 so both could drift if you travelled. They read your profile setting now.",
    ],
  },
  {
    version: "1.465.11",
    date: "2026-09-23",
    changes: [
      "Text no longer runs through the clock. Scroll any screen and a soft fade now sits behind the status bar, so captions and numbers pass under it instead of through it. It is not there when you are at the top of a screen, and it appears on every tab without each one having to ask for it.",
    ],
  },
  {
    version: "1.465.10",
    date: "2026-09-23",
    changes: [
      "The Sleep card on Home prints its stage hours in a readable colour. Each figure was painted in its own stage's colour, and Deep's is a dark navy \u2014 on the card it was very nearly invisible. The coloured dot and the bar beside it are unchanged, so you can still tell the stages apart at a glance.",
    ],
  },
  {
    version: "1.465.9",
    date: "2026-09-23",
    changes: [
      "Moving between the main tabs from inside a screen \u2014 finishing a walk, saving a fitness test, tapping a day on the timeline \u2014 now switches tabs the way the tab bar does, instead of rebuilding all five screens from scratch. Fifteen places did it the slow way, including two on the home screen that sat on adjacent lines and behaved differently for no reason you could see.",
      "Home and More no longer overwrite each other's scroll position. Both stay loaded at once and were saving to the same slot, so returning to one could drop you where you had been in the other.",
    ],
  },
  {
    version: "1.465.8",
    date: "2026-09-23",
    changes: [
      "Good, warning and bad now look the same everywhere. Your score colours and your recovery colours were two different sets \u2014 the green on a readiness band and the green on a muscle-recovery bar were visibly different colours in dark mode, not two shades of one. They all follow the theme now, so they also stay correct if the palette ever changes.",
    ],
  },
  {
    version: "1.465.7",
    date: "2026-09-23",
    changes: [
      "Three screens that held stale numbers until the app was restarted now update when the thing behind them changes. Health's heart-rate card kept showing pre-sync data after a ring sync while the home screen's strip had already moved; Health's Activity History never showed an activity you confirmed from the home screen; and editing your macro targets left the Nutrition rings measuring against the old ones. A tab switch did not fix any of them.",
    ],
  },
  {
    version: "1.465.6",
    date: "2026-09-22",
    changes: [
      "The Nutrition screen's 7-day calorie chart and the adherence figures under it now update when you log a food. They only updated when you deleted one \u2014 same screen, same numbers, and adding a meal left them showing whatever they held when the app started, until it was restarted. Switching tabs did not help.",
      "If the calorie budget beside the ring cannot be refreshed after you log something, the card now says so and offers a Retry instead of quietly showing you the figure from before your entry. It also no longer blanks the budget and macro targets outright when the server answers with nothing.",
    ],
  },
  {
    version: "1.465.5",
    date: "2026-09-22",
    changes: [
      "Training phases are no longer coloured like warnings. The AI periodization card painted Realise \u2014 your peak output phase \u2014 in the same red the app uses for something going wrong, and painted Deload green while the home screen calls a deload recommendation amber or red. A phase is a category, not a verdict, so the five now use a cool range and green, amber and red are kept for telling you how something is going. The home deload banner also had a third shade of amber of its own; it uses the shared one now.",
    ],
  },
  {
    version: "1.465.4",
    date: "2026-09-22",
    changes: [
      "Four more day labels \u2014 the weekly nutrition chart, the recommendation card, the week-day sheet and the nutrition date header \u2014 now come from the one place that decides how a date reads, instead of each spelling out its own format. The text is unchanged; this is the groundwork that stops screens drifting apart, which is what had the activity list printing a raw 2026-09-15 next to a properly formatted time.",
    ],
  },
  {
    version: "1.465.3",
    date: "2026-09-22",
    changes: [
      "Faint grey text across the app is now readable. Forty-five labels were dimmed past the point where they meet the accessibility floor for body text, and the contrast check could not see them because it only looked at the colours themselves, not at how transparent they were drawn. The worst was the word \"rest\" in the calendar at 7 pixels and half-faded \u2014 the only thing marking a past rest day apart from a day you logged nothing at all, so at low screen brightness the month read as empty. That one is now at full strength.",
    ],
  },
  {
    version: "1.465.2",
    date: "2026-09-22",
    changes: [
      "Your weight now reads the same everywhere. The same weigh-in showed as 82.45 kg on the home card, 82.5 kg in the day detail and 82.45kg \u2014 no space \u2014 in the week sheet, because each screen decided its own rounding and spacing. One place decides both now, and run duration got the same treatment: a 42.4-minute run no longer reads 42.4 on the finish screen and 42 when you reopen it.",
      "Fixed a pace that could print as 5:60/km. Anything that rounded up to exactly the next minute showed sixty seconds instead of rolling over \u2014 so a 5:59.6 pace read 5:60/km rather than 6:00/km. It affected every pace on every screen.",
    ],
  },
  {
    version: "1.465.1",
    date: "2026-09-22",
    changes: [
      "Home now tells you when your scores failed to load instead of just leaving a gap. The whole row \u2014 readiness, sleep, the illness note and the deload banner \u2014 disappeared if the request failed, with no spinner and no message, so it looked like a day with nothing to show. It now says \u201cScores didn't load \u2014 pull to refresh\u201d, but only after it has quietly retried three times, so a slow morning still just looks slow.",
    ],
  },
  {
    version: "1.465.0",
    date: "2026-09-22",
    changes: [
      "The morning check-in now asks whether today is better, about the same, or worse than yesterday \u2014 three taps at the top of the sheet. The 1-to-5 recovery scale below it has produced exactly two different numbers in 81 days and you have never once moved the slider, which is the normal fate of an absolute self-rating: comparing two days is a much easier question to answer than scoring one. Nothing is pre-selected and skipping it stores nothing, on purpose. The old scale is unchanged and still there.",
    ],
  },
  {
    version: "1.464.9",
    date: "2026-09-22",
    changes: [
      "The Training Load number is now the colour of its own zone. It was painted amber \u2014 the warning colour \u2014 no matter what the reading was, so a perfectly normal 1.05 showed in amber beside the words \"Optimal zone\" and above a line saying 0.8 to 1.3 is the green zone. The card disagreed with itself twice in one glance. Green in the optimal zone, amber when elevated, red when high, grey when undertraining.",
    ],
  },
  {
    version: "1.464.8",
    date: "2026-09-22",
    changes: [
      "Groundwork for a better morning question. The recovery slider asks you to rate today on its own, and in 81 days it has only ever produced two different answers \u2014 which makes it useless for working out what actually affects how you feel. The app can now store a simpler one: better, the same, or worse than yesterday. Nothing asks it yet; the question itself is the next change. Skipping it stores nothing at all rather than a middle value, which is the point.",
    ],
  },
  {
    version: "1.464.7",
    date: "2026-09-22",
    changes: [
      "Your morning recovery and sleep-feel sliders no longer count as answers unless you actually move one. The sheet starts both at the middle and remembers whether you touched them \u2014 and in 97 check-ins you have moved recovery zero times, so every reading of it was the app's own starting position, not something you said. The calibration reports, the readiness-versus-recovery chart, the day review and the AI's session prescription all now ignore a slider you left alone. Expect those charts to go empty rather than change: three answers that are real are worth more than 78 that are not. Nothing already saved was altered.",
    ],
  },
  {
    version: "1.464.6",
    date: "2026-09-22",
    changes: [
      "Five screens stop cutting off the wrong thing. The exercise list clipped long names flat with no ellipsis and lost the green done tick with them, so an exercise you had already logged looked unlogged. Mid-set, the injury chip took half the header and squeezed the exercise title to about fifteen characters. The food diary cut names at twenty-two characters, which is shorter than 130 of your items. The weekly Volume tile dropped its \"kg\" onto a second line every week you trained. And the workout HR summary cut the \"3 of 4 sets\" caveat off the longest-named exercises \u2014 the ones where it mattered most.",
    ],
  },
  {
    version: "1.464.5",
    date: "2026-09-22",
    changes: [
      "Activity dates now read as dates. The activity history row and the activity detail sheet printed the raw \"2026-09-15\", on the line directly above a properly formatted time. They now read \"15 Sept\" and \"Tuesday 15 September\", the same way every other screen writes a date. The day detail was already writing the long form and now uses the same shared formatter to do it.",
      "One calorie label on the home timeline said \"Cal\" where the other 155 places in the app say \"kcal\". Same unit, same number \u2014 it now says kcal too.",
    ],
  },
  {
    version: "1.464.4",
    date: "2026-09-22",
    changes: [
      "One estimated 1RM now shows the same number everywhere. A lift stored at 92.25 kg read as 92.5 on the ready screen, ~92 in the exercise list, 92.3 in the stats sheet and on the strength trend, and 92.25 in the exercise summary \u2014 four numbers for one lift, in one session. The ready screen was the worst of them: it was rounding to the nearest pair of plates, which is the right thing to do for a weight you are about to load and the wrong thing for a number you are only reading.",
    ],
  },
  {
    version: "1.464.3",
    date: "2026-09-22",
    changes: [
      "When the AI cannot write a summary, you now get the figures instead of an error. Your day review, weekly recap, health insight and workout recap each work out every number themselves before asking the AI to write the sentences about them \u2014 and all four used to throw that away and show an error if the AI call failed. They now show what was recorded, and say plainly that it is not the written summary. The fallback is never saved, so the next attempt still gets to replace it.",
      "AI requests now give up after 30 seconds instead of waiting indefinitely. Nothing enforced a time limit anywhere, and a single retry could double however long the first attempt took. The limit covers the retry too, so the whole request is bounded \u2014 and at 30 seconds it is roughly six times the slowest AI call this app has ever recorded.",
    ],
  },
  {
    version: "1.464.2",
    date: "2026-09-22",
    changes: [
      "A number that failed to load now shows as \u2014 instead of as a zero. If the streak request failed, Home read \"0 days\" and \"0 sessions this week\" \u2014 the same thing it shows when you genuinely have not trained. Profile was worse: a failed load read as Level 1, Novice, 0 XP, with a lifetime of zeros including your best-ever streak. Both now leave the figure blank and say so, so a missing reading can no longer be mistaken for a bad one.",
    ],
  },
  {
    version: "1.464.1",
    date: "2026-09-21",
    changes: [
      "Progress bars now glide instead of stuttering. The contributor bars, the walk pacer, the meal macro rows and the workout time bar all animated their width, which makes the phone re-lay-out the whole row on every frame \u2014 and nudges the labels and numbers beside them. They now scale instead, which the GPU handles on its own. The calorie bar is deliberately unchanged: its fill is a colour ramp, and scaling it would change which colour the leading edge shows.",
    ],
  },
  {
    version: "1.464.0",
    date: "2026-09-21",
    changes: [
      "Your recommended calorie, protein, carb, fat, water and step targets are now calculated from your own measurements \u2014 body composition, your measured resting rate, and your goal \u2014 instead of being chosen by the AI. It was already calculating all six and then asking the model for its own numbers on top; the last recommendation you applied suggested 5,000 steps where the calculation said 10,000, and 150g of protein where it said 115g. The AI now explains the targets and still flags when your logged training suggests a different activity level, which recalculates them. Your currently saved targets are unchanged \u2014 re-run the recommendation to see the calculated ones.",
    ],
  },
  {
    version: "1.463.0",
    date: "2026-09-21",
    changes: [
      "Buttons now respond to a press. The shared button had no pressed state at all on a touch-only app \u2014 it only had a hover state, which a finger cannot produce and which Android can leave stuck on after a tap. It now dips very slightly under your thumb.",
      "Sheets open in 300ms instead of 500ms, on the same motion curve as the tabs and page transitions. The 500ms was a library default nobody had tuned, and it was two and a half times slower than moving between pages.",
    ],
  },
  {
    version: "1.462.1",
    date: "2026-09-21",
    changes: [
      "The program editor built a full copy of the exercise catalogue for every exercise row \u2014 around 3,900 hidden list entries on a 25-exercise program, rebuilt from scratch on every keystroke while you typed an exercise name. It now builds one shared list.",
    ],
  },
  {
    version: "1.462.0",
    date: "2026-09-21",
    changes: [
      "Open any past day and the stress chart now lists what you were doing, with the stress reading beside each workout, meal, walk and sleep. Where the ring recorded nothing at that moment it says \"no reading\" rather than showing a zero \u2014 on an average day only about half your day is measured, so the list also tells you how many of the day's events actually carry a reading.",
    ],
  },
  {
    version: "1.461.0",
    date: "2026-09-21",
    changes: [
      "The heart-rate charts now draw your stress for the day over the top of your heart rate, on the same clock. You asked to be able to match a stressed stretch to what you were doing at the time \u2014 now you can read it against your heart rate, your sleep block and your workouts in one place. Where the ring stopped sampling the stress line breaks rather than guessing across the gap.",
    ],
  },
  {
    version: "1.460.7",
    date: "2026-09-20",
    changes: [
      "A deload prescription you had already dismissed could keep setting every working set to 52 percent long after it expired. Opening the session re-stamped the stale one instead of replacing it, so it never aged out and the Deload chip kept appearing on days your own readiness said you were fine \u2014 which is why the explain screen could read 100/100 STRONG FIT beside it. Those are two separate systems and only one of them was stuck. An expired prescription is now replaced whatever state it was left in, except a pending offer, which has its own timer.",
    ],
  },
  {
    version: "1.460.6",
    date: "2026-09-20",
    changes: [
      "Un-ticking a logged dose and ticking it again no longer changes the time the dose is recorded at. It used to overwrite that time with the moment of the second tap \u2014 on one Retatrutide dose that moved a single injection's record by 35 minutes, and nothing on screen said it had happened. Nothing was double-recorded; the day's entry was always the one entry. Ticking a dose for the first time still stamps it then, as before. One trade-off worth knowing: re-ticking was the only way to change a recorded time, so until an editable time control is added, a wrong time cannot be corrected from the app.",
    ],
  },
  {
    version: "1.460.5",
    date: "2026-09-20",
    changes: [
      "The 14-day trend charts used to draw a straight line across days they had no reading for, so a gap in the data looked exactly like a measurement. They now break the line where a day is missing, put a dot on a lone reading that would otherwise be invisible, and say how many days are missing beside the chart's title. This affects every trend chart \u2014 resting heart rate, HRV, HR recovery, wear time, session duration, workout density, protein, steps, water and skin temperature.",
    ],
  },
  {
    version: "1.460.4",
    date: "2026-09-20",
    changes: [
      "The vial sheet used to tell you your saved dose was \"changed in Manage supplements, under Amount\" \u2014 a screen that does not exist under that name. The control is called just \"Manage\", it is ten-pixel grey text in the Supplements header, and it sits on the screen behind the sheet telling you to find it. Searching for the words was never going to work. The note now ends \"Change it\", and tapping that takes you straight there. The Manage control also got a proper thumb-sized tap area without getting visually bigger.",
    ],
  },
  {
    version: "1.460.3",
    date: "2026-09-20",
    changes: [
      "Saving or activating a program now checks what it was sent before writing it. The route that stores your programs accepted whatever arrived and passed it to the database unexamined \u2014 a mistyped or renamed field was written as a successful save of the wrong thing rather than refused. Nothing you do in the app changes; the three screens that save programs were each checked against the new rules, and a test now fails if a future change to a program field forgets to allow it through.",
    ],
  },
  {
    version: "1.460.2",
    date: "2026-09-20",
    changes: [
      "Body Battery now says \u201cLimited data\u201d straight away on a day it has no heart-rate readings at all, instead of waiting an hour first. The card holds off judging how well it is measuring you for the first hour after you wake \u2014 a reading rate worked out over twenty minutes means nothing \u2014 but that grace was being extended to days with no readings whatsoever, which no amount of waiting improves. So for the first hour of such a day the card showed a confident \u201cGood / Steady / 50\u201d with nothing marking it as unmeasured. A genuinely sparse morning is still given its hour.",
    ],
  },
  {
    version: "1.460.1",
    date: "2026-09-20",
    changes: [
      "The HR-recovery figure on the heart-rate page now only appears when it was actually measured over a full minute. It is the drop in your heart rate 60 seconds after a set, but nothing checked that the two readings behind it were really 60 seconds apart \u2014 with the ring's sparser sampling a single reading could stand in for both, reporting a recovery of zero from one data point. Where the readings cannot support the number you will now see a gap instead, which is the honest answer. Expect gaps over stretches where the chest strap was not worn.",
    ],
  },
  {
    version: "1.460.0",
    date: "2026-09-20",
    changes: [
      "New on the Health tab's Training list: Movement Balance, showing how your last 60 days of sets split across push, pull, legs and core. Until now that split was only reachable by running a query against the database \u2014 every other muscle view covers the current week, and the one that does span months measures tonnage, which flatters legs because they move far heavier loads and would have hidden exactly what this is for. There is no target and no verdict: there is no honest universal push-to-pull ratio, so the card shows you the numbers and leaves the judgement to you. Shoulders count as push and lower back as neither push nor legs \u2014 counting it as legs would inflate them on pull days.",
    ],
  },
  {
    version: "1.459.3",
    date: "2026-09-20",
    changes: [
      "Your readiness score is the app's own \u2014 worked out here from your ring's overnight data \u2014 but three places still called it \"Oura readiness\", including Home's own neighbour one tap away, which simply calls it \"Readiness\". They all say \"Readiness\" now. The one that mattered was invisible: the same wording went into the prompt behind the \"Why this session?\" explanation, so the written answer credited the number to Oura too.",
    ],
  },
  {
    version: "1.459.2",
    date: "2026-09-19",
    changes: [
      "Coming back to a screen no longer forgets where you were just because your finger touched it. Returning to a list restores your scroll position, but that restore waits for the page to finish loading enough content to hold it \u2014 and while it was waiting, any touch at all cancelled it for good and left you at the top. A finger resting on the screen has not scrolled anything, so only an actual drag stops it now. This is the suspected cause of back navigation still landing at the top on the phone, where the back gesture is itself a touch arriving as the new screen appears \u2014 suspected, not yet confirmed there.",
    ],
  },
  {
    version: "1.459.1",
    date: "2026-09-19",
    changes: [
      "\"kcal left\" now updates the moment you log food, instead of waiting for you to switch tabs and come back. The ring and the macros were already moving instantly; the number beside them was the server's subtraction against what you had eaten BEFORE the meal, and nothing asked it for a fresh one. Editing a logged item and deleting one had the same gap \u2014 all three update now. The figure lands a moment after the ring, because the budget half genuinely comes from the server.",
    ],
  },
  {
    version: "1.459.0",
    date: "2026-09-19",
    changes: [
      "The morning check-in no longer fills in your energy level for you. It used to open with one already picked, chosen from your readiness score \u2014 and then that answer fed 10% of the same readiness score straight back in. Over 62 days your saved level was exactly what the app would have picked on 45 of them, so most of what looked like your own reading was the score talking to itself. Now nothing is pre-selected and Save waits for you to tap one. Skipping the check-in entirely counts as neutral, which is what it always did. Two things follow: \u26a1 Pumped is finally reachable \u2014 the old auto-fill had no way to choose it, which is why it has never once been logged \u2014 and your readiness will read a little lower on days you would have left the default alone, because that default was sitting 22 points above neutral.",
    ],
  },
  {
    version: "1.458.0",
    date: "2026-09-18",
    changes: [
      "The guided walk now picks today's fast/slow structure for you, instead of reopening whichever preset you used last. It reads how much Zone 2 your week still has open: a large gap gets the long 5-min work blocks, a moderate one the shorter 3/3 rhythm, and once the week's Zone 2 is done it stops prescribing intervals altogether and gives you one continuous easy block \u2014 that walk is for steps, not stimulus. The session stays about 30 minutes either way, so the only thing that changes is the shape. Today's choice is the first slide, with its reason written on it, and your own saved Custom setup is untouched \u2014 swipe to it and it is exactly as you left it.",
    ],
  },
  {
    version: "1.457.14",
    date: "2026-09-18",
    changes: [
      "The friends leaderboard's all-time streak is now actually all-time. It was computed over the last 90 days only, so it could never print a number above 90 no matter how long you had really trained \u2014 yours is 102. The best-weeks column had the same ceiling and is lifted too. Nobody's training changed; the board was only ever allowed to see a quarter of it.",
    ],
  },
  {
    version: "1.457.13",
    date: "2026-09-18",
    changes: [
      "Your streak now counts your training instead of counting the window it was looked up through. It read 90 and then dropped to 89 on a day you trained \u2014 your real streak is 102 days, unbroken since 8 June. The screen walked back a year while the server only sent 90 days, and every day beyond that read as a rest day rather than as missing data, so the number was pinned to the edge of the window and slid around as that edge moved. Your card may show the old figure until its cache turns over.",
    ],
  },
  {
    version: "1.457.12",
    date: "2026-09-18",
    changes: [
      "When your biomarkers drift far enough for the app to notice, it now tells you WHICH ones \u2014 \"Resting HR and HRV are drifting from your baseline\" instead of \"some biomarkers are drifting\". It names the one or two actually driving the reading, and it deliberately says nothing about what the drift might mean: the only two times this has ever triggered, the cause was not illness. Note this line is not on screen yet \u2014 the wording is ready, the place to show it is not.",
    ],
  },
  {
    version: "1.457.11",
    date: "2026-09-17",
    changes: [
      "The log-food sheet counts against today's real budget, so the app stops showing two different calorie goals two taps apart. The sheet was reading your stored rest-day goal \u2014 a different number from the day's budget, not a stale copy of it \u2014 so it said 1660 while the nutrition card said 1506, and its progress bar stayed green at 1361 when you actually had 151 kcal left. The end-of-day review had the same fault, and also fell back to a flat 2000 when no goal was set; it now shows the day's budget with your earned movement in it, or no ratio at all when there is nothing to measure against.",
    ],
  },
  {
    version: "1.457.10",
    date: "2026-09-17",
    changes: [
      "Soreness you tick yourself keeps counting in full. The check-in pre-selects muscles it already knows are sore, and those no longer count twice against your session \u2014 but a muscle you add yourself is information the app does not otherwise have. The check-in now records which ticks were its own suggestions at the moment you save, so one you volunteered still lowers the score even when the app would have guessed it anyway, and an offline check-in is recorded against what was true when you made it rather than whenever it reaches the server.",
    ],
  },
  {
    version: "1.457.9",
    date: "2026-09-17",
    changes: [
      "The \u201cWhy this session?\u201d screen no longer calls its match score your readiness. The big ring shows how well the session fits today \u2014 what is recovered and what is overdue \u2014 and it was captioned \u201creadiness\u201d and graded on the readiness scale, so it could read 84 HIGH in green directly above your actual readiness of 37 and a strong deload warning. It now says how well the session fits, with fit wording to match.",
    ],
  },
  {
    version: "1.457.8",
    date: "2026-09-17",
    changes: [
      "Telling the app your back is sore now actually changes what it recommends. The session picker compared muscle names letter for letter, and \"Back\" is not a muscle the exercise list contains \u2014 it has lats, upper back and traps \u2014 so ticking it moved every score by exactly zero. You could report a wrecked back and still be recommended a pull session at full confidence. The same mismatch meant a core exercise never found its own recovery figure and was treated as fully rested, throwing away a real 86%.",
    ],
  },
  {
    version: "1.457.7",
    date: "2026-09-17",
    changes: [
      "The session picker stops counting your soreness twice. It was pre-ticking sore muscles for you off its own recovery model, then penalising those same muscles a second time for being ticked \u2014 so the fact that you trained legs 47 hours ago got counted once as \"69% recovered\" and again as a flat 40. That flat number also erased the ordering the model had just worked out: quads at 69 and chest at 49 both became 40, hiding that your legs were fresher than your push muscles. On your own numbers it changed the pick \u2014 Upper won at 84 to Lower's 74, where without the double count Lower wins at 85. A muscle you tick yourself still counts in full; that is real information the model does not have, and it now stays that way even after the muscle's recovery catches up.",
    ],
  },
  {
    version: "1.457.6",
    date: "2026-09-16",
    changes: [
      "Health Connect data now lands on the right day when your profile timezone is not Brisbane. The sync could take your timezone but was never given it, so it fell back to Brisbane \u2014 correct for the owner and silently wrong for anyone else, shifting a day's steps, calories and sleep across a date boundary.",
    ],
  },
  {
    version: "1.457.5",
    date: "2026-09-16",
    changes: [
      "The guided walk stops telling you to push on every single fast block. Its fast target was 70% of your heart-rate reserve \u2014 133 bpm \u2014 which you have never once reached in 44 attempts, averaging 98.5, because that target is not reachable by walking for someone your age. It is now a band of 101\u2013118, which is 60\u201370% of your max and where \"conversational aerobic\" actually sits. The cue can also tell you to ease off now, which it never could before: a fast block only had a floor, so the only thing it could ever say was push.",
    ],
  },
  {
    version: "1.457.4",
    date: "2026-09-16",
    changes: [
      "Your maintenance calories are now checked against how much you actually move. The app works out two of them on every screen \u2014 one from what you eat and what the scale does, one from your resting burn plus your measured movement \u2014 and it never compared them. The first had drifted to a figure implying hard training six or seven days a week, against roughly 3,500 steps a day. It is refused now rather than quietly nudged into range, and the app falls back to the estimate your movement supports.",
    ],
  },
  {
    version: "1.457.3",
    date: "2026-09-16",
    changes: [
      "Health data synced from your phone is filed against your own day now, not the phone's. If you travelled, readings taken overnight could land on the wrong date \u2014 and the overnight HRV and blood-oxygen windows, which only count midnight to 8am, could miss the night entirely. Both now use the timezone in your profile.",
    ],
  },
  {
    version: "1.457.2",
    date: "2026-09-16",
    changes: [
      "Your daytime stress figure no longer counts the hours you were asleep. It was measuring the whole calendar day, so more than four in ten of the half-hours behind it were recorded while you were in bed \u2014 and one in five of the minutes it called high stress. Worse, your sleeping hours were also setting the bar the rest of the day was judged against: because your heart rate is low asleep, leaving those hours in raised the baseline, and your waking hours were then scored as stressed for falling below it. Both are fixed, so the number now describes your day.",
      "A restless night at a high heart rate also used to be counted as daytime stress. It no longer is \u2014 it belongs to your sleep and readiness, which already read it.",
    ],
  },
  {
    version: "1.457.1",
    date: "2026-09-16",
    changes: [
      "A high-stress day no longer recommends a deload on its own, and no longer sends you a High stress day notification. The daily stress figure behind both was running high on four days in five — it is built mostly from your night, which reads as stressed even when the day was not — so it was telling you to back off almost every day, which is the same as telling you nothing. A genuinely stressful day still counts through the other signals, and elevated temperature and illness still recommend a deload as before.",
      "When that notification did fire it was also hiding your low-readiness alert, because only the most specific alert of the day is sent. Low readiness now reaches you on those days.",
    ],
  },
  {
    version: "1.457.0",
    date: "2026-09-16",
    changes: [
      "Your week in review is its own page now, instead of a banner that expands. It opens from the weekly notification, from the banner on Home, and from a permanent Week in review entry in Health beside the calendar \u2014 so it is still there after you have dismissed the banner. As well as the written summary it draws the week: tonnage day by day, readiness, sleep, HRV and high-stress minutes each against the week before with their seven daily readings, your personal records, muscle volume, and the month around the week.",
      "A stray asterisk no longer appears at the end of your weekly and daily summaries. The text was being repaired as though it were still arriving, which added a closing mark to writing that was already finished.",
    ],
  },
  {
    version: "1.456.23",
    date: "2026-09-16",
    changes: [
      "A meal in your diary now shows its protein, carbs and fat without being opened. The breakdown was only drawn once you tapped the meal to see its ingredients, and because a section holding a single meal leaves its totals to that meal's own row, the macros were nowhere to be seen \u2014 while a section holding one loose food right below it showed all three.",
    ],
  },
  {
    version: "1.456.22",
    date: "2026-09-16",
    changes: [
      "The COMPLETED stamp on a session card no longer comes and goes. It was waiting on the exercise list to load before it would draw, so on a slow connection \u2014 or for a session whose exercises have no muscle diagram \u2014 the card told you three other ways that you had trained (the green ring, the Start Again button) while the stamp itself never appeared.",
      "\"Leave workout?\" no longer appears after you have finished. Pressing back on the session list could raise the prompt on a screen with no workout to leave, and a prompt raised legitimately during a workout could follow you onto the next screen instead of closing with the workout it was asking about.",
      "The intensity control now says Deload whenever today's loads have actually been reduced. A deload applied for illness or soreness cuts each exercise without marking the session as a deload week, so the control read \"Full \u2014 as prescribed\" above a session prescribed at half your usual weights.",
    ],
  },
  {
    version: "1.456.21",
    date: "2026-09-15",
    changes: [
      "A weigh-in you declined by mistake can be claimed back. Tapping \"Not me\" used to be final, and that mattered more than a lost reading: your healthy weight range is anchored to the last weigh-in you confirmed, so if your weight genuinely moved a long way \u2014 a gap, an illness, an injury \u2014 and the reading that proved it was declined, every weigh-in afterwards fell outside the range too, with nothing able to reset it. Scale settings now lists recent declined weigh-ins with the time each was taken, and claiming one files the weight and re-anchors your range.",
    ],
  },
  {
    version: "1.456.20",
    date: "2026-09-15",
    changes: [
      "Removing a meal photo now asks first. The bin on a meal picture deleted it on a single tap and offered only an undo notice afterwards \u2014 and that notice disappears on its own. A photo you take in the app is not saved to your gallery, so once it went it was gone for good. You get a confirmation now, and the undo is still there behind it for a picture you chose from your gallery, which you can always pick again.",
    ],
  },
  {
    version: "1.456.19",
    date: "2026-09-15",
    changes: [
      "The back button closes an open panel instead of moving the page behind it. With the meal builder open, pressing back was taking you to the home screen with the builder still sitting on top \u2014 and anything you had typed into it went with the page. The same thing happened to every sheet and dialog in the app: on a tab it jumped you home, and on the home screen itself it put the app in the background. Back now closes whatever is on top first, by the same route the X button takes, so anything a panel does when you close it still happens. Pressing back during a workout still asks before leaving.",
    ],
  },
  {
    version: "1.456.18",
    date: "2026-09-15",
    changes: [
      "The heart rate on your home screen and the one on the Heart Rate page stop looking like they disagree. Home shows last night\u2019s resting rate; the detail page shows today\u2019s current, lowest, average and highest. Both were simply labelled \"Heart Rate\", so a resting 60 sitting beside a current 73, a low of 50 and a high of 125 read as one number being wrong. Home now says \"Resting HR\" \u2014 except on the rare occasion it can only find a live reading, where it stays generic because that one is not a resting rate \u2014 and the four figures on the detail page are now headed \"Today so far\".",
    ],
  },
  {
    version: "1.456.17",
    date: "2026-09-15",
    changes: [
      "Body Battery now admits when it has nothing to go on. An account that has never worn the ring was shown a level of 50 labelled \"Good\", with a half-filled bar and no warning \u2014 while everything else on the same screen correctly showed a dash. The \"Limited data\" note it already had was being skipped in exactly that case: it appeared when there were too few readings, and disappeared again when there were none at all. It now appears whenever the reading cannot be supported, so a number you should not trust says so.",
    ],
  },
  {
    version: "1.456.16",
    date: "2026-09-15",
    changes: [
      "The intensity tag on each exercise no longer claims a rep range it is not reading. A squat prescribed at 72.5% was tagged Hypertrophy \u2014 correct, since the tag is worked out from the weight alone \u2014 but its tooltip said \"typically 8\u201312 reps\" directly above a prescription of 2\u00d76, which the same table calls Strength. The tooltip now says the tag is named from load alone, so it tells you what it measured instead of contradicting the set and rep count beside it.",
    ],
  },
  {
    version: "1.456.15",
    date: "2026-09-15",
    changes: [
      "Pressing back from a screen you opened inside a tab returns you to that tab instead of dumping you on Home. Going to More, opening Profile details and pressing back was landing on the home screen while the address still said More \u2014 the app was restoring the screen you were on before you switched tabs, not the tab itself. Switching tabs and then going back now behaves the same way whichever tab you started from.",
    ],
  },
  {
    version: "1.456.14",
    date: "2026-09-15",
    changes: [
      "Bodyweight exercises no longer show a weight to load. The prescription card was telling you to put 85 kg on a Hanging Leg Raise and 90 kg on a Pull-Up — there is no bar on either. Those numbers were a percentage of the internal strength score the app keeps for bodyweight moves, which is built from your reps, not from any weight. The card now shows the percentage on its own for those exercises, the way it already did for anything it had no strength figure for. Weighted exercises are unchanged.",
    ],
  },
  {
    version: "1.456.13",
    date: "2026-09-15",
    changes: [
      "Bodyweight exercises now show the rep max you actually reached. A set of 11 hanging leg raises was being read back as an 8 RM, on the ready screen, the pre-workout list, the stats sheet, the strength card, the trend charts and the year review \u2014 the screen printed \"Last: 11 reps\" four lines above \"REP MAX 8 RM\". The cause was that the estimate is stored with an all-out-set discount applied and was being converted back without it. The same number sets your prescribed reps on bodyweight moves, so those were short by the same proportion, roughly a quarter: expect target reps on those exercises to go up. Your coach was being told the low figure too, and a line meant to suggest a working set had been telling it to aim for a single rep on every bodyweight exercise; it now suggests 80% of your real rep max.",
    ],
  },
  {
    version: "1.456.12",
    date: "2026-09-14",
    changes: [
      "The scale stops asking whether every unfamiliar reading is you. It now judges a weigh-in three ways instead of two: close to your last confirmed weight it is simply saved, a long way off it is quietly set aside as somebody else's, and only a reading in between — one it genuinely cannot separate — still asks. The band it claims was measured from your own history rather than picked: every weight you have confirmed sits inside it, including your largest day-to-day swing, and it stays several kilograms clear of the other readings this scale has produced. Readings it sets aside are no longer thrown away either; the raw measurement is kept, so nothing is destroyed by a decision the app made on its own.",
    ],
  },
  {
    version: "1.456.11",
    date: "2026-09-14",
    changes: [
      "Your protein, carb and fat targets now follow your calorie budget for the day instead of the goal figure stored in settings. They start at your resting rate and grow as you move, so the grams and the calories are finally the same number seen two ways — before this they could differ by several hundred calories, and no amount of walking closed the gap. Protein stays where it is, because it is set per kilogram of bodyweight and a walk does not change what your body is made of; carbs and fat absorb the difference, keeping the ratio between them. If your stored goal was higher than your budget, expect your carb and fat targets to come down. The card no longer carries the paragraph that used to explain the mismatch, because there is no longer a mismatch to explain.",
    ],
  },
  {
    version: "1.456.10",
    date: "2026-09-14",
    changes: [
      "A completed fitness test now also logs itself as an activity, so it counts towards the calories you have earned for the day. A Cooper run appears as a run and a 6-minute walk test as a walk, with the time, distance and heart rate the test recorded. Before this, the test saved its score and nothing else: your heart-rate zone minutes were credited automatically, which made it look like the test had counted, while the calorie side of the day saw no exercise at all. The quick resting-HR test is unchanged and logs no activity — a minute of effort between two minutes of sitting is not a cardio session.",
    ],
  },
  {
    version: "1.456.9",
    date: "2026-09-14",
    changes: [
      "The meal builder can now add one of your saved meals. Pick it from the new Your meals tab beside Your foods, and it drops in as its individual ingredients, each of which you can then edit or remove like any other. Building a meal out of other meals no longer means typing every ingredient again. One thing to know: what you add is a copy taken at that moment, so editing the original meal later will not change a meal you have already built from it.",
    ],
  },
  {
    version: "1.456.8",
    date: "2026-09-14",
    changes: [
      "A fitness test run indoors no longer invents a VO₂max. Both the Cooper run and the 6-minute walk take your distance from GPS and nothing else, so on a treadmill they finished a full, correctly-timed test with almost no distance and scored it anyway — the Cooper as a negative number, the 6-minute walk as a normal-looking figure that was not measured at all. Now the test saves your heart rate and time, skips the score, and says it needs GPS. An outdoor test is unchanged.",
    ],
  },
  {
    version: "1.456.7",
    date: "2026-09-14",
    changes: [
      "Finishing a workout or an activity now returns you to the Workout tab itself rather than a separate copy of the same screen. The copy was a leftover from before the app had tabs: it looked identical but sat outside the tab bar, so the other tabs had to reload when you moved on, and back from it did not take you Home. Four more leftover addresses that only forwarded somewhere else were removed at the same time. Nothing you tap has changed where it goes.",
    ],
  },
  {
    version: "1.456.6",
    date: "2026-09-14",
    changes: [
      "Pressing back on Health, Workout, Nutrition or More now takes you to Home. It used to do nothing at all: the app switches between the five tabs without adding to the browsing history — they are side by side, not stacked — so there was nothing for back to go back to, and the press was simply swallowed. Back from Home still minimises the app, and back from a screen you opened on top of a tab (a meal, a day) still returns to that tab rather than jumping Home.",
    ],
  },
  {
    version: "1.456.5",
    date: "2026-09-14",
    changes: [
      "Your workout times are right again. Sessions were printing as two or three minutes — one 38-minute session showed as 3 — because the app was rebuilding the session length from the individual exercises instead of using the finish time it had already recorded, and the last set of every exercise was not saving the moment you logged it. Both are fixed: the day now shows the real length, measured from when you started to when you finished. Sessions logged before this keep the wrong internal timestamps on their exercises, which cannot be recovered, but their displayed length is now correct.",
    ],
  },
  {
    version: "1.456.4",
    date: "2026-09-14",
    changes: [
      "The energy explainer now says what your calorie base leaves out: the energy it takes to digest food, and small everyday movement your phone cannot count — standing, fidgeting, housework. Neither is estimated, so on a still day your real burn runs a little above what the app shows. You were right that the base misses some basic metabolic needs; the app now says so rather than inflating the number with a guess.",
      "The Calorie Nudge card now prints how confident that maintenance figure is and how many days it is built from, the same way the energy card and the balance bar already did. It was the only place showing the number without its confidence — and the only one with a button that writes it straight into your goal.",
    ],
  },
  {
    version: "1.456.3",
    date: "2026-09-14",
    changes: [
      "The AI recommendation card now tells you what happens if you don't press Accept, because the answer depends on the recommendation and the card looked the same either way. On a normal progression it says the numbers are already loaded and Accept only settles the phase decision. On a deload, a swapped session or a rest day it warns, in bold, that starting the workout without answering trains your program's normal loads rather than what is on screen — which is the case where ignoring the button quietly discards the advice.",
    ],
  },
  {
    version: "1.456.2",
    date: "2026-09-14",
    changes: [
      "The get-ready screen has a clock again on bodyweight exercises. The warm-up bar was built from percentages of your working weight, so on a pull-up — where there is no weight to take a percentage of — the whole thing disappeared and the screen just sat there. Your phone's notification was counting down the same 60 seconds the entire time. There is now a plain get-ready bar wherever the three-stage ramp does not apply: bodyweight, an AMRAP test, solo mode, or anything logged at zero. It runs to the same total the notification uses.",
    ],
  },
  {
    version: "1.456.1",
    date: "2026-09-14",
    changes: [
      "Cardio Baselines has moved to the Cardio tab, under your heart profile. It was in the Health tab's training list between Muscle Volume and Workout Density — every card around it about lifting, this one holding VO₂max and heart-rate recovery — and it is the only way into the fitness tests, so it was also the only signpost to the 6-minute walk, Cooper and resting-HR protocols. It now sits beside the rest of your heart data, above the picker where you choose what to do today, which is when taking a test is actually an option.",
    ],
  },
  {
    version: "1.456.0",
    date: "2026-09-14",
    changes: [
      "The stress-by-hour chart now reaches past days. Swipe to any day on the day screen and it is there under the read-through, drawn the same way as today's — which is the point of the change rather than a side effect: today's chart used to be built from a different calculation than a stored day's, so comparing one day against another was comparing two things. Both now come from the same stored readings. The cost is stated on the chart: it says the time the readings stop at, because a stored day ends at the last sync rather than at this minute.",
    ],
  },
  {
    version: "1.455.1",
    date: "2026-09-13",
    changes: [
      "The line under your macro targets that explains the day's calorie budget now adds up. It was breaking the budget into a resting figure, your goal adjustment and what you had moved \u2014 the three parts of the old calculation \u2014 while the budget beside them came from the new one, so it named 1,294 and then listed parts totalling 2,078. It also meant two different numbers on the same screen were both called your resting figure. It now names the parts the budget was actually built from, and on a day before you have moved it simply says the budget is your resting rate rather than printing the same number twice.",
    ],
  },
  {
    version: "1.455.0",
    date: "2026-09-13",
    changes: [
      "Body Battery now shows when today ran stressed, on a clock. Open the card and under the daytime-stress strip there is a 24-hour chart: the hours you were stressed sit high, overnight is shaded because it runs positive for everyone, and hours the ring did not record are left blank rather than joined up \u2014 on an average day it records about 13 of 24, so the blanks are most of it. It says how many hours were measured, and it makes no judgement about the day. Past days are not reachable yet.",
    ],
  },
  {
    version: "1.454.3",
    date: "2026-09-13",
    changes: [
      "Your calorie budget now starts at your own resting burn rather than the calorie target you typed in. It is your measured RMR re-scaled onto today's fat-free mass \u2014 1,342 kcal, against the 1,325 the test recorded \u2014 and it moves on its own as your weight does, which a typed number cannot. Walking and training add to it through the day exactly as before. Your stored target goes back to being a target: changing it no longer changes what the day's budget counts against. Note that resting burn leaves out the energy spent digesting food and everyday fidgeting, so the number you see before moving is the floor, not a full day.",
    ],
  },
  {
    version: "1.454.2",
    date: "2026-09-13",
    changes: [
      "The \u201cYour rest vs the plan\u201d table under Rest discipline can now fall back to the server when the phone\u2019s own copy of your set history has nothing to show \u2014 on a fresh install, for instance, before everything has synced down. Where your device does have the history it is still used, unchanged.",
    ],
  },
  {
    version: "1.454.1",
    date: "2026-09-13",
    changes: [
      "The vial sheet now says which vial each thing belongs to. The date you already saved sits at the top under \u201cThe vial you\u2019re using\u201d, and the form below it is headed \u201cOpen a new vial\u201d \u2014 the two dates on that screen were both correct and there was nothing saying they were different vials. The Dose field is now \u201cTry a dose\u201d under \u201cWork out the units\u201d, and says outright that it is not saved and where your real dose is changed. And the button that opens a second vial says so before you press it.",
    ],
  },
  {
    version: "1.454.0",
    date: "2026-09-13",
    changes: [
      "Photographing a food now saves the photo with it, and scanning a barcode saves the product picture the lookup already found. Neither used to \u2014 every food logged by camera or barcode was left without an image, on rows that are drawn around one. The photo is stored as a small thumbnail, and correcting a scan afterwards no longer throws it away.",
    ],
  },
  {
    version: "1.453.0",
    date: "2026-09-13",
    changes: [
      "The rep max on a bodyweight exercise summary is now the reps you actually did, read from the set as logged, instead of a number worked back out of the strength estimate. Working it backwards loses information \u2014 and at 5 versus 6 reps it cannot be done at all, because both store the identical estimate, so a 6-rep set could only ever be shown as 5. The previous session's figure comes from that session's own logged set too, rather than from whichever set happened to be most recent.",
    ],
  },
  {
    version: "1.452.1",
    date: "2026-09-12",
    changes: [
      "The \u201ckcal left\u201d figure on the Nutrition ring was counting against a different budget from the one Home\u2019s donut shows \u2014 the estimator rather than your goal, about 336 kcal apart for you. Anchoring the budget to your goal this morning changed what the donut counts against and left the ring behind. Both now count against the same number, and so do the colour band and its label.",
    ],
  },
  {
    version: "1.452.0",
    date: "2026-09-12",
    changes: [
      "Your week in review now shows the numbers behind the write-up. Under the paragraph you get the same four trends the daily review has \u2014 resting heart rate, steps, session volume and weight \u2014 but over the last five weeks, each compared with the four weeks before it. A week you recorded nothing for says so rather than being drawn as a zero.",
    ],
  },
  {
    version: "1.451.0",
    date: "2026-09-12",
    changes: [
      "Your daily calorie budget is now your own goal plus what you earn by moving, instead of a number the app worked out for you. It used to start from a calibrated estimate of your maintenance, and that estimate had climbed to 2,196 kcal \u2014 about 600 above what you expect, rising day by day, and 1.44\u00d7 your BMR in a field labelled resting. Your stored goal took no part in it and there was no way to opt out. The estimate is still shown so you can see what it believes; it just no longer decides what you eat to. The line under the ring now names your goal rather than a resting base and a deduction, and the macro grams finally share a denominator with the calorie figure above them.",
    ],
  },
  {
    version: "1.450.0",
    date: "2026-09-12",
    changes: [
      "Admin \u2014 the Exercises tab is usable on a phone again. Exercise names were being squeezed to nothing by the row's four action buttons, so a row showed a truncated equipment line and no name at all; the actions now sit on their own line and every name reads in full.",
      "Admin \u2014 deleting an exercise, re-mirroring a GIF and regenerating one all ask first. The delete fired on a single tap, and the two GIF buttons quietly replaced a correct GIF with a new one; they now say what will be replaced, and only when something would actually be overwritten.",
      "Admin \u2014 a new one-at-a-time GIF review: each GIF large, with its exercise name and target muscles, and two buttons to mark it right or wrong. Flagging one records it and nothing else \u2014 no AI call fires \u2014 so the wrong ones collect into a set you can decide about.",
      "Admin \u2014 the GIF coverage figure was wrong in both halves: it counted retired exercises in the total and ignored custom-URL GIFs that were already showing on the row. It now counts what is actually there.",
    ],
  },
  {
    version: "1.449.0",
    date: "2026-09-12",
    changes: [
      "The app is no longer black. Every panel, card, sheet and input was built from a grey with no colour in it at all, so the accent colour you pick could only ever appear on top \u2014 the surfaces underneath stayed the same regardless. They are now built from the hue you chose, and lifted enough that you can see it: pick Blue and the whole app goes cool, pick Orange and it warms, and the custom hue slider moves the surfaces too, not just the highlights. Text contrast is unchanged or better, and cards now separate from the page on their own rather than relying on their outline.",
    ],
  },
  {
    version: "1.448.4",
    date: "2026-09-12",
    changes: [
      "The note under the Nutrition ring explaining why the macro grams and the calorie budget disagree was wrong twice over. It said the grams were your stored goal (they are your goal scaled up by what you have moved) and it blamed the difference on today's movement \u2014 which is in both numbers, so it cancels and the gap never closes. It now prints your stored goal beside the computed budget, breaks the budget into resting burn, goal adjustment and movement, and says plainly that moving more raises both.",
    ],
  },
  {
    version: "1.448.3",
    date: "2026-09-12",
    changes: [
      "Your rep max on a bodyweight exercise now matches the reps you actually did. An 11-rep set was showing as 8 RM \u2014 the estimate is discounted when it is taken to failure, and the summary card was undoing that discount with the wrong formula, so every bodyweight rep max read low.",
    ],
  },
  {
    version: "1.448.2",
    date: "2026-09-12",
    changes: [
      "A first session now actually opens in AMRAP mode. It was correctly labelled \u201cBaseline\u201d at the top while the set cards below prescribed a normal three sets \u2014 because a check asked whether those exercise names had ever been logged in the program, which is true of any session you rebuild.",
      "That mattered for more than the labels: the same flag decides which formula estimates your 1RM, and finishing the session copies that estimate into the anchors the whole cycle is then prescribed from.",
    ],
  },
  {
    version: "1.448.1",
    date: "2026-09-11",
    changes: [
      "A session you add to an existing program now starts with its calibration workout again. If its exercises had been logged before, the app was quietly taking those old numbers as the starting point and skipping the AMRAP \u2014 so a rebuilt session began prescribing from weights it had never measured.",
      "It also waits until every exercise has a starting number before calling the calibration done. One session had three of its four exercises anchored and was marked complete, which left the fourth with nothing and no way to ask for it.",
      "Any session already carrying borrowed numbers puts itself back into calibration the next time you open it. Sessions you calibrated properly, or set up from prior data on purpose, are left alone.",
    ],
  },
  {
    version: "1.448.0",
    date: "2026-09-12",
    changes: [
      "The weight dial takes pounds. Tap the little \u0022kg\u0022 under the number to swap it to \u0022lb\u0022 \u2014 the dial then steps in 2.5 lb, which is what dumbbells actually come in, and what gets logged is still the kilogram equivalent. It remembers the choice per exercise, so the couple of lb dumbbells stay lb and everything else stays kg.",
      "This is the thing that went wrong in June: three dumbbell exercises were logged in pounds into the kilogram field, which inflated their 1RMs, volume and personal records until a repair tool put them back.",
    ],
  },
  {
    version: "1.447.0",
    date: "2026-09-12",
    changes: [
      "The chips at the top of Home no longer get cut off on the right. The two battery readings now share a single pill instead of taking one each \u2014 two pills were using two thirds of the space the row has, just to show two numbers \u2014 and the percent sign moved into the spoken label, since a number next to a battery icon already reads as a percentage.",
      "All the pills are slightly narrower too, which is what you asked for. On its own that was not enough: measured on the phone's width, the row needed 279 px in the afternoon and only had 224.",
    ],
  },
  {
    version: "1.446.4",
    date: "2026-09-11",
    changes: [
      "Leaving the Nutrition tab for the coach and coming back returns you to where you were scrolled, instead of the top. The other tabs already did this; Nutrition scrolls its own container and was never wired up.",
      "The single-day health screen no longer ends flush with the bottom of the phone \u2014 the last card had nothing below it, so on gesture navigation it sat against the gesture bar.",
    ],
  },
  {
    version: "1.446.3",
    date: "2026-09-11",
    changes: [
      "Launching from the home-screen icon no longer bounces through a redirect first, and the app makes five fewer requests on start-up \u2014 the warm-up was fetching things a screen was already asking for.",
      "The weather chip says something when it cannot load, instead of pulsing forever. Its cache is also per-location now: after travelling it showed the old city's weather for up to half an hour and skipped the fetch that would have corrected it.",
    ],
  },
  {
    version: "1.446.2",
    date: "2026-09-10",
    changes: [
      "The vial's weight-response chip no longer says \"not enough weigh-ins yet\" when it has them. There are two grey states and they were sharing a label: too few readings to work with, and enough readings whose range still crosses your band. The second now reads \"Not called yet\" \u2014 it was contradicting the line underneath it counting your weigh-ins.",
    ],
  },
  {
    version: "1.446.1",
    date: "2026-09-10",
    changes: [
      "A vial now records the day you actually mixed it, instead of the day you happened to enter it. There is an Opened on date on the vial sheet, and the date on a vial you already saved can be corrected in place \u2014 saving a second vial would not have helped, since the newest date wins. Everything the vial card measures runs from that day, so it being a few days late is what made the weight response say it had no weigh-ins.",
    ],
  },
  {
    version: "1.446.0",
    date: "2026-09-09",
    changes: [
      "An injured exercise no longer squeezes the set list mid-workout. The full injury warning now sits on the ready screen \u2014 above the bar weight and the set targets, where you actually decide whether to swap the movement or go lighter \u2014 and during the set it is a chip beside the exercise name, with Swap still one tap away. The AMRAP instruction is gone from the set screen: the ready screen already says it, at more length.",
    ],
  },
  {
    version: "1.445.1",
    date: "2026-09-09",
    changes: [
      "The Nutrition energy card now says why your macro grams and your calorie budget do not add up to the same number. They are anchored to different things \u2014 the grams to your stored daily goal, the budget to your resting burn plus what you have moved \u2014 and they stay that far apart all day rather than meeting later. The \u24d8 also explains that your resting burn already has your habitual movement taken out of it, so the figure beside \"for your goal\" is not a second deduction.",
    ],
  },
  {
    version: "1.445.0",
    date: "2026-09-09",
    changes: [
      "Health \u2192 Trends \u2192 Rest discipline now also shows what your plan asks for rest against what you actually take, per prescription. It is a plain table, not a score \u2014 the point is whether the numbers in your program are the ones you want, since your rest tends to sit at its own pace rather than follow them.",
    ],
  },
  {
    version: "1.444.0",
    date: "2026-09-09",
    changes: [
      "The vial sheet now shows how your weight has responded since you opened the current vial \u2014 the rate per week, the range it could really be, and your target band. The colour only appears once the whole range falls on one side of that band; until then it says so rather than guessing, because a couple of weigh-ins cannot tell 0.4 kg a week from 1.2.",
    ],
  },
  {
    version: "1.443.5",
    date: "2026-09-09",
    changes: [
      "Profile details now shows your tests and scans too \u2014 a DEXA scan, a lab-measured resting rate and a fitness test, each with the day it was taken. Numbers that share a name with something else on the page say which one they are: the scan\u0027s body fat is not the scale\u0027s, and a measured resting rate is not the scale\u0027s estimate.",
    ],
  },
  {
    version: "1.443.4",
    date: "2026-09-09",
    changes: [
      "Telling the plan you did not eat a meal now sticks. The answer could quietly come back a moment later and the meal would ask again \u2014 nothing was lost, but you had to answer it twice.",
    ],
  },
  {
    version: "1.443.3",
    date: "2026-09-09",
    changes: [
      "When you add ingredients to a meal, your own foods and the food database are now two tabs instead of two lists stacked with the estimate button between them.",
    ],
  },
  {
    version: "1.443.2",
    date: "2026-09-09",
    changes: [
      "A supplement can no longer hold two different doses. Amount and unit come first and are what the app counts; the free-text line below becomes a Note once you set an amount, and the supplement list now shows the amount rather than the note.",
    ],
  },
  {
    version: "1.443.1",
    date: "2026-09-09",
    changes: [
      "The AI Periodization card now says how much of a session\u0027s baseline is done \u2014 \u00273 of 5 exercises logged\u0027 \u2014 instead of showing the same \u0027Baseline needed\u0027 whether you had done none of it or nearly all of it.",
    ],
  },
  {
    version: "1.443.0",
    date: "2026-09-09",
    changes: [
      "Deleting a training session from a program no longer throws it away. Saving used to erase the session and its exercises for good; now the rows are kept behind the scenes, so a delete you regret is recoverable rather than final.",
      "Workouts you already logged stay attached to the session you trained them under. Removing that session from your program used to cut the link \u2014 the history stayed, but it no longer knew which session it belonged to \u2014 and it took the session\u0027s phase and cycle progress with it.",
    ],
  },
  {
    version: "1.442.0",
    date: "2026-09-09",
    changes: [
      "Finishing your AMRAP baseline session now actually completes the baseline. It used to stay on \u0027Baseline needed\u0027 no matter how many you did \u2014 the only way forward was the \u0027Use prior data\u0027 button, which skips the session you just ran. Your measured 1RM from those sets is what the AI starts prescribing from.",
      "A part-finished baseline keeps what it measured. Log three of five exercises and those three are saved, so a later session finishes the job instead of starting over.",
    ],
  },
  {
    version: "1.441.5",
    date: "2026-09-09",
    changes: [
      "Your weekly weight trend is no longer overstated on days you skip the scale. It was measuring change per weigh-in rather than per day, so weighing in about three days in four made a steady 0.7 kg/week read as 1.0 \u2014 which tipped it past the healthy range and showed \u0027Faster than ideal pace\u0027 in amber for an ordinary rate.",
      "The weight trend on the Body screen and the one behind your calorie targets are now the same calculation. They disagreed by about 1.5x on the same data.",
    ],
  },
  {
    version: "1.441.4",
    date: "2026-09-09",
    changes: [
      "More admin screens now tell a database problem apart from a permissions one \u2014 the feedback list, the user list, the exercise and media tools all used to answer \u0027forbidden\u0027 for any failure. Deleting a feedback item with a mistyped id now says the id is wrong instead.",
      "Removing someone from the invite list now works whatever capitalisation or spacing you type. It previously had to match the stored address exactly, and a mismatch quietly did nothing while still reporting success.",
    ],
  },
  {
    version: "1.441.3",
    date: "2026-09-09",
    changes: [
      "The admin error log and pending-count screens now say \u0027service unavailable\u0027 when the database cannot be reached, instead of \u0027forbidden\u0027. They previously reported a permissions problem for any failure \u2014 including on the error log itself, which is the screen you open when something is already wrong.",
    ],
  },
  {
    version: "1.441.2",
    date: "2026-09-09",
    changes: [
      "When last night is still syncing, it no longer counts towards the \u0027vs your recent nights\u0027 comparison it is being measured against \u2014 so the bars stop shifting under the reading while the night fills in.",
    ],
  },
  {
    version: "1.441.1",
    date: "2026-09-09",
    changes: [
      "Recent on Log Food now shows everything you have logged lately, not just the foods from whichever meal the time of day suggested. It also shows twelve instead of five, and appears as soon as the sheet opens.",
    ],
  },
  {
    version: "1.441.0",
    date: "2026-09-09",
    changes: [
      "If your ring missed the start of a night, you can now tell it what time you actually went to bed \u2014 on the Sleep screen, under the stages. It only affects your bedtime average; the recorded night is left exactly as it was.",
    ],
  },
  {
    version: "1.440.0",
    date: "2026-09-08",
    changes: [
      "More \u2192 Profile details now shows everything the app has measured about you underneath the fields you fill in \u2014 body composition, vitals, resting rate and your sleep averages, each with the date it was taken. Anything that has never been measured is left out rather than shown blank.",
    ],
  },
  {
    version: "1.439.0",
    date: "2026-09-08",
    changes: [
      "A dose calculator for anything you measure in milligrams. Enter what went into the vial and how much water, and it shows the concentration \u2014 then type a dose in mg and it gives you the units to draw, how many doses are left in the vial, and a warning if one dose is more than the syringe holds. Open it from the syringe icon on the supplement.",
    ],
  },
  {
    version: "1.438.6",
    date: "2026-09-08",
    changes: [
      "Fixed a way to permanently break your own Profile tab. A handful of reserved words \u2014 \u0027constructor\u0027 and seven others \u2014 were accepted as a title even though they are not titles, and once one was saved the Profile tab failed to draw at all, including the screen you would use to change it back. Those are now refused like any other unknown title.",
    ],
  },
  {
    version: "1.438.5",
    date: "2026-09-08",
    changes: [
      "Deleting a session in the program editor now asks first, and says what goes with it \u2014 \u0027Delete Lower and its 5 exercises?\u0027 rather than deleting on the tap. If you delete one anyway, an Undo appears in the editor until you save.",
    ],
  },
  {
    version: "1.438.4",
    date: "2026-09-08",
    changes: [
      "Switches are green when they are on, instead of near-white. A white pill on a dark screen read as switched off \u2014 the same thing that made the selected exercise-role badge look disabled. They follow your chosen accent colour, so they change with it.",
    ],
  },
  {
    version: "1.438.3",
    date: "2026-09-08",
    changes: [
      "When a Readiness, Sleep or Activity score cannot be worked out, the screen now says which of two things happened instead of just showing a dash. \u0027Nothing recorded for today\u0027 means it needs data; \u0027Not enough history to score this yet\u0027 means it just needs more days \u2014 only the second one fixes itself.",
      "The score circles on Home say the same thing to a screen reader, which previously heard only \u0027Readiness: dash\u0027.",
    ],
  },
  {
    version: "1.438.2",
    date: "2026-09-08",
    changes: [
      "The Sleep Goal box on the Goals screen is drawn like the Steps, Water and Calorie boxes above and below it. It had no border, so in a column of boxes it read as text rather than something you can type in.",
    ],
  },
  {
    version: "1.438.1",
    date: "2026-09-08",
    changes: [
      "If your week in review fails to load, the banner on Home now says so and you can tap to try again. It used to disappear \u2014 and because it only tries once a week, one failure quietly cost you that week\u0027s recap with nothing on screen to explain it.",
    ],
  },
  {
    version: "1.438.0",
    date: "2026-09-08",
    changes: [
      "The End of Day wrap-up now shows how today compares with the last week. Resting heart rate, steps, session volume and weight each get a small chart of the past eight days and a line saying how far today sits above or below the week\u0027s average.",
      "Only the stats you actually recorded appear \u2014 a stat with nothing in the last eight days is left out rather than shown empty, and one with history but no reading today keeps its chart and says so.",
    ],
  },
  {
    version: "1.437.1",
    date: "2026-09-08",
    changes: [
      "The goal fields on the Goals screen no longer show an example number in the empty box. They say what the field wants \u2014 \u0027ml per day\u0027, \u0027kcal per day\u0027 \u2014 because the number the app actually recommends for you is on the button right below each one, and the two did not agree.",
    ],
  },
  {
    version: "1.437.0",
    date: "2026-09-07",
    changes: [
      "A cat collection. Every day you train gives you a cat, and so does every day with steps and every night you sleep. Five turn into a bigger one, four of those into a bigger one again \u2014 three separate rows, one per habit.",
      "Leave it too long between days and a row loses its smallest cat, one at a time, and a big one breaks back down rather than disappearing. Rest days you chose, and deloads the app asked you to take, do not count against you at all \u2014 how long a gap can be comes from your own schedule.",
      "There is a Collection card for the home screen, off until you switch it on in More \u2192 Home Widgets. It shows whichever row is closest to its next cat and how many more days that takes. Tapping it opens the full collection, which explains all of the above in plain words.",
      "The cats are emoji for now rather than drawn characters, so the drawing can wait until the collection has been used for a while.",
    ],
  },
  {
    version: "1.436.41",
    date: "2026-09-07",
    changes: [
      "You can change an exercise\u0027s role on the program review screen now. The review screen is where you can see the whole program at once \u2014 so it is where you notice one session has two main lifts \u2014 and it was the only screen where you could not fix it. Tap the Main / Secondary / Accessory badge under an exercise name to change it.",
      "The three roles are called the same thing everywhere. Review used to say Main / Compound / Accessory and the program editor said Main Compound / Secondary Compound / Accessory, for the same three settings.",
      "The role picker in the program editor no longer runs off the edge of the sheet with \u0027Accessory\u0027 half cut off, and the role you have chosen is marked in green instead of a white block that read as switched off.",
    ],
  },
  {
    version: "1.436.40",
    date: "2026-09-07",
    changes: [
      "Water logged just after midnight now counts on the day you logged it. The quick-add on the web fell back to the server's idea of the date, which could put it on the wrong day; the offline path already used yours.",
      "A meal plan can no longer show a negative gram figure for a macro. It took a target under two grams split across five meals to produce one, but it was possible.",
      "When suggesting a fresh meal fails, the message no longer says it could not rewrite the meal — nothing was being rewritten.",
    ],
  },
  {
    version: "1.436.39",
    date: "2026-09-07",
    changes: [
      "Small buttons across the app are the size they were drawn again. A rule that gave every button a 48\u00a0px minimum was inflating the ones designed smaller \u2014 the muscle chips in the program editor came out as filled circles with the label floating in the middle, and the same happened to the plus/minus steppers, the colour swatches, the filter chips and the screenshot-remove badge on the feedback sheet. Each one now draws at its own size and keeps an invisible touch area so it is no harder to tap.",
      "The edit badge on your profile picture sits on the avatar\u0027s corner again instead of below it.",
    ],
  },
  {
    version: "1.436.38",
    date: "2026-09-07",
    changes: [
      "The scale no longer estimates body fat, BMR or metabolic age when your height, date of birth or sex is missing from your profile. It was filling those gaps with 170 cm, 35 years and the female formula, then saving the result as a real measurement. Weigh-ins with a gap now save the weight only.",
      "Weighing in twice with the same reading no longer stores the same measurement twice in the raw archive.",
    ],
  },
  {
    version: "1.436.37",
    date: "2026-09-07",
    changes: [
      "Text you type into a meal plan — shops, foods to exclude, meals you usually eat — is now quoted to the AI as your words rather than mixed in with the app's own instructions. An excluded-food entry phrased as a command could rename the whole plan and every meal in it.",
      "The rules that stop the AI inventing superlatives or slipping into pounds and Fahrenheit now reach every screen that writes text for you, instead of about half of them.",
    ],
  },
  {
    version: "1.436.36",
    date: "2026-09-07",
    changes: [
      "Fixed the ring's wear time recording almost no wear on days you wore it all night. Three weeks of days said the ring was on your finger for under an hour and a half, which pulled them out of your HRV and resting-heart-rate baselines and dimmed the readiness reading. New days are recorded correctly; the affected days from 14 August to 4 September need a one-off Redecode to be rebuilt.",
    ],
  },
  {
    version: "1.436.35",
    date: "2026-09-07",
    changes: [
      "The sleep-and-performance insight was counting each exercise as a separate day. It said \u201c233 paired days\u201d where you had 48, and judged how reliable the pattern was against that inflated number. It now counts days, so the figure it quotes is the one you actually have \u2014 and a pattern it calls reliable now has to survive the real count.",
    ],
  },
  {
    version: "1.436.34",
    date: "2026-09-07",
    changes: [
      "Starting a deload week now updates the weights on screen straight away. Confirming it changed your program but left the cached session cards and the home recommendation showing full-intensity targets \u2014 for up to six hours, or until you restarted the app.",
    ],
  },
  {
    version: "1.436.33",
    date: "2026-09-07",
    changes: [
      "Four exercises added for training at home. Hamstring curls you can do with a stability ball or a towel on the floor \u2014 the only knee-flexion options before were a machine or a Nordic curl, which needs your ankles held down. And two for the adductors, which had exactly one exercise in the whole library and it needed a machine.",
    ],
  },
  {
    version: "1.436.32",
    date: "2026-09-07",
    changes: [
      "The session timing breakdown now measures your setup time over the right interval. It was showing only the last few seconds before your first set \u2014 the bar-load moment \u2014 and comparing that against an estimate meant for the whole gap between exercises, so setup always looked minutes faster than expected when it was usually slower.",
    ],
  },
  {
    version: "1.436.31",
    date: "2026-09-07",
    changes: [
      "Program generation and exercise swaps stop offering you kit you do not own. Twenty-two exercises in the catalogue had no equipment recorded against them, and a blank entry was being read as \u201cneeds nothing\u201d \u2014 so machine exercises passed a home-gym filter that should have excluded them. The blanks are filled in, and a new exercise can no longer be saved without saying what it needs.",
    ],
  },
  {
    version: "1.436.30",
    date: "2026-09-07",
    changes: [
      "A generated session can no longer come back with two main lifts in it. The role on each exercise is what sets its percentages and sets, and nothing was checking how many of each a session got \u2014 so a session could be handed two exercises at the heaviest band where your programs carry one. Second compounds are untouched: two of those is normal.",
    ],
  },
  {
    version: "1.436.29",
    date: "2026-09-07",
    changes: [
      "A generated session now fits the number of exercises you actually do. The planner was reserving a rest period after the last set of every exercise \u2014 a rest you never take, because what follows the last set is walking to the next station, which it was already counting. On a 60-minute session that one double-count was worth a whole exercise: it prescribed four where your own history has five.",
    ],
  },
  {
    version: "1.436.28",
    date: "2026-09-07",
    changes: [
      "The first-session banner no longer suggests a weight for bodyweight exercises. It was telling you to load 82.5 kg on a pull-up \u2014 that number is an internal strength index, not kilograms, and 70% of it means nothing. Bodyweight movements now say so, with your rep max beside them.",
    ],
  },
  {
    version: "1.436.27",
    date: "2026-09-07",
    changes: [
      "The meal builder now shows the macros per portion, not just the calories. Set a recipe to 4 portions and the footer divided the calories but left protein, carbs and fat as the whole-batch figures beside them \u2014 so the row mixed two different things with only one of them labelled. It now shows a Batch line and a Per portion line, each labelled.",
    ],
  },
  {
    version: "1.436.25",
    date: "2026-09-07",
    changes: [
      "Your workout streak now allows the rest days your own schedule has in it. It assumed one day off was the most you could take, which broke the streak every week for anyone training two days a week with a gap between them \u2014 the app knew the schedule and was not reading it.",
    ],
  },
  {
    version: "1.436.24",
    date: "2026-09-06",
    changes: [
      "Groundwork for the injectable-dose tracker: a vial can now record how it was mixed, and each dose records the time it was taken along with the mix it came from. Nothing is on screen yet — this is the part that has to exist before any dose is logged, because a dose recorded without it cannot be corrected later.",
    ],
  },
  {
    version: "1.436.23",
    date: "2026-09-06",
    changes: [
      "Hardened the sign-in page against password guessing. The limit on failed attempts could be reset by adding a space to the email address, which made repeated guessing against one account effectively unlimited; it now counts every spelling of an address together, and a second limit caps attempts from one source across all accounts.",
    ],
  },
  {
    version: "1.436.22",
    date: "2026-09-06",
    changes: [
      "Deactivating an account now takes effect on its very next request. Until this, someone already signed in kept full access to their data for as long as their existing login lasted \u2014 up to a week \u2014 even though a fresh sign-in was correctly turned away.",
    ],
  },
  {
    version: "1.436.20",
    date: "2026-09-06",
    changes: [
      "Dragging your meal types into a new order used to say it saved even when the server refused — which happens when the list on screen still shows a meal type deleted somewhere else. It now tells you, and reloads the list so the order on screen is the one that is actually stored.",
    ],
  },
  {
    version: "1.436.19",
    date: "2026-09-06",
    changes: [
      "The strength card no longer reads a deload week as a collapse. An exercise whose most recent session was a deload showed an empty bar and a drop equal to your entire one-rep max; it now shows your last real estimate and compares against the one before it.",
    ],
  },
  {
    version: "1.436.18",
    date: "2026-09-06",
    changes: [
      "A meal with only one food in it shows its protein, carbs and fat again. The breakdown was hidden whenever a meal held a single item, so you could see that it was 150 kcal and nothing about what those calories were made of.",
    ],
  },
  {
    version: "1.436.17",
    date: "2026-09-06",
    changes: [
      "About no longer looks like it is contradicting itself. The app version and the Android build version are different things and both were right, so a green tick appeared to vouch for the smaller one; each now says what it governs.",
      "The Android build row names the version actually installed on your phone and the date it was built, so you can tell whether a native fix has reached the device without looking it up.",
    ],
  },
  {
    version: "1.436.16",
    date: "2026-09-06",
    changes: [
      "The blank screen when you come back to the app should now paint on its own. It was never a crash \u2014 scrolling fixed it, which means the page was there all along and just was not drawn, so the app now gives the screen the same nudge your finger did.",
    ],
  },
  {
    version: "1.436.15",
    date: "2026-09-06",
    changes: [
      "Leaving the app open overnight and coming back to it now shows the new day. Home, Health and Nutrition kept the numbers they loaded when the app was last started, so the greeting said one day and the cards below it said the day before \u2014 the only way out was closing and reopening the app.",
    ],
  },
  {
    version: "1.436.14",
    date: "2026-09-06",
    changes: [
      "The BMI card now says its category comes from a body fat reading corrected to your DEXA scan, rather than just \"via body fat %\". The number and the category are unchanged \u2014 the card was already using the corrected figure and only the label was short.",
    ],
  },
  {
    version: "1.436.13",
    date: "2026-09-06",
    changes: [
      "Supplements can now record an actual amount. A supplement carries an amount and a unit, and the row shows what today's log recorded rather than what the definition currently says \u2014 so changing the dose later does not rewrite what a past day shows.",
      "A supplement whose dose changes can be set to ask for the number each time it is ticked, for anything on a titration schedule.",
      "Supplements can carry a started and a stopped date. Days outside that window count as not taking it, rather than as a missed dose.",
    ],
  },
  {
    version: "1.436.12",
    date: "2026-09-06",
    changes: [
      "The date and the battery pills at the top of Home no longer run into the buttons beside them. When the row is too narrow the date shortens instead, so the pills stay whole and readable.",
    ],
  },
  {
    version: "1.436.11",
    date: "2026-09-06",
    changes: [
      "The two BMR figures on the Body tab now say where each comes from, so it is clear why they differ. One is calculated from your lean mass, the other from your weight and height \u2014 and the card that shows the second no longer claims your scale measured it, because it does not. Your visceral fat number says it comes from BMI and age for the same reason.",
    ],
  },
  {
    version: "1.436.10",
    date: "2026-09-06",
    changes: [
      "Renaming an activity type that no longer exists used to fail with a blank server error. It now says the activity type was not found.",
    ],
  },
  {
    version: "1.436.9",
    date: "2026-09-05",
    changes: [
      "Dragging your meal types into a new order used to report success even when the order was not saved \u2014 which happened whenever the list on screen included a meal type that had already been deleted somewhere else. It now saves the whole order or none of it, and says so.",
      "Admin actions on the users and exercise lists no longer report success for a user or exercise that is not there.",
    ],
  },
  {
    version: "1.436.8",
    date: "2026-09-05",
    changes: [
      "Deleting a supplement, injury, food entry, saved meal or meal type used to say it worked even when it had not \u2014 a stale entry, or one that was not yours, was confirmed as deleted and then reappeared on the next sync. It now tells you the delete failed instead of pretending it succeeded.",
    ],
  },
  {
    version: "1.436.7",
    date: "2026-09-04",
    changes: [
      "An account that has been deactivated, or has signed up but not yet been approved, could still reach the app's data directly even though the app itself sent it to the waiting screen. It now gets refused there too. Nothing changes for an active account.",
    ],
  },
  {
    version: "1.436.6",
    date: "2026-09-04",
    changes: [
      "The \u201cWeighing you\u2026\u201d bar should stop appearing when nobody is on the scale. The scale re-sends its last reading when the app reconnects to it, and the app was treating that as a new person stepping on. Needs the new app build to take effect \u2014 if it still happens, the app now records enough to say why.",
      "The weigh-in progress bar was finishing four seconds before the scale actually gave up trying, so it told you to step off too early. It now runs the full time the scale is still working.",
    ],
  },
  {
    version: "1.436.5",
    date: "2026-09-04",
    changes: [
      "Two pieces of the daily stress and resilience picture were not being backed up from the phone to the server. They were saved on the phone and sent, and the server quietly ignored them. Now they are kept, so a restore or a new phone brings them back.",
      "The app now records why a day's training load could not be worked out \u2014 not enough movement data, readiness still learning, or a missing profile detail. Nothing looks different, but the reason a day is blank can now be answered instead of guessed at.",
    ],
  },
  {
    version: "1.436.4",
    date: "2026-09-03",
    changes: [
      "The Colmi ring now sends its raw readings to the server and the server reads them, instead of the app reading them on the phone. Nothing about a sync looks different, but a decoding fix can now be applied to readings already collected \u2014 three of this week's ring fixes had to be, and each one needed the app to be up to date first.",
      "The order the ring sent its readings in was not being recorded. It is now, and a sync stored before today can still be re-read correctly.",
    ],
  },
  {
    version: "1.436.3",
    date: "2026-09-03",
    changes: [
      "Your HR Recovery Profile now says how much of your training it can actually read. Most lifting rests never get your heart rate high enough to measure recovery from, and four rows of numbers looked like a complete picture either way.",
    ],
  },
  {
    version: "1.436.2",
    date: "2026-09-03",
    changes: [
      "A night from the Colmi ring was recorded as 19 hours of sleep. The ring tells us how long its sleep record is, and that length can be longer than the record \u2014 the leftover bytes decoded as three stretches of four and a quarter hours each, through the middle of a working day. The night was 8.9 hours. Readings that came from those leftover bytes have been removed, and the ring's sleep now stops where the real record does.",
    ],
  },
  {
    version: "1.436.1",
    date: "2026-09-02",
    changes: [
      "Last night's sleep score now tells you when your ring is still sending the night through, instead of showing a number that quietly changes later. The sleep screen says what is happening; the Home tile marks it.",
      "A night that has finished syncing is left unmarked, so the warning means something when you see it.",
    ],
  },
  {
    version: "1.436.0",
    date: "2026-09-02",
    changes: [
      "A guided walk now tells you the phase changed. Fast and slow each get their own vibration, so you can tell which way the pace just went without taking the phone out, and the screen washes the new phase's colour past the edges instead of only swapping a word.",
      "The cue fires on the change itself, so reopening a walk that is already running no longer buzzes as if something just happened.",
    ],
  },
  {
    version: "1.435.0",
    date: "2026-09-02",
    changes: [
      "Finishing a guided walk now takes you to Health, where the walk you just did is in your activity history, instead of a screen offering to start another one.",
      "The activity tab no longer opens pre-filled with the name of an activity you already finished. It starts on the type picker, as it should.",
    ],
  },
  {
    version: "1.434.3",
    date: "2026-09-02",
    changes: [
      "Heart-rate recovery now counts the sets that peak in the 105-119 range instead of dimming them as noise \u2014 they shed about 11.5 bpm in the first minute, which is real recovery the chart was hiding.",
      "The bands were also re-cut to the range your sessions actually reach, while keeping the higher bands that only cardio cooldowns get to, so a hard run and a heavy set are still compared separately.",
    ],
  },
  {
    version: "1.434.2",
    date: "2026-09-02",
    changes: [
      "Your calibrated maintenance calories can no longer come out below your own resting burn, which is not physically possible and was one tap from becoming your daily target.",
      "When the numbers land there it now says so and falls back to the formula estimate, instead of quietly handing you a very low target built from part-logged days.",
    ],
  },
  {
    version: "1.434.1",
    date: "2026-09-02",
    changes: [
      "The workout engine no longer reads light accessory sets as harder than expected. On easy sets it could not state a real expectation, so it fell back to the lowest value on the slider and then read your honest score as effort running high \u2014 which quietly triggered most of its load reductions.",
      "Those sets are now left out of that judgement entirely rather than counted as neutral, so a back-off only happens when the sets it is based on actually say something.",
    ],
  },
  {
    version: "1.434.0",
    date: "2026-09-02",
    changes: [
      "The screen you land on after a guided walk now shows the calories it burned, beside the duration and heart rate.",
      "The figure is worked out after the walk is saved, so the tile shows a dash for a moment and then fills in \u2014 and stays a dash rather than showing zero if you finished the walk with no signal.",
    ],
  },
  {
    version: "1.433.0",
    date: "2026-09-02",
    changes: [
      "Building a meal plan now starts as a conversation with your coach instead of seven screens of questions. It opens knowing your calorie target and when you train, so there is less to answer.",
      "The old step-by-step setup is still there, one tap under the same button, in case you would rather work through the screens.",
    ],
  },
  {
    version: "1.432.0",
    date: "2026-09-02",
    changes: [
      "Ask AI Coach about your meal plan and it draws the plan as a card \u2014 every meal with its calories and how many ingredients it has \u2014 instead of writing it out in a paragraph.",
      "One button on the card copies every meal into My Foods, where they log in one tap and can be edited like any other saved meal. Meals already saved show a tick and are skipped, so pressing it twice never makes duplicates.",
      "The plan is meant to be disposable after that \u2014 what you keep is the meals.",
    ],
  },
  {
    version: "1.431.2",
    date: "2026-09-02",
    changes: [
      "Fixed a case where turning on Full over a deload said \u0022every exercise is back to its pre-deload weights\u0022 when nothing had actually changed. It now says the deload is built into the whole session and that Full does not alter today's targets.",
    ],
  },
  {
    version: "1.431.1",
    date: "2026-09-02",
    changes: [
      "When you scan or enter a food whose protein, carbs and fat do not add up to the calories it claims, the review screen now says so and offers to use the figure the macros come to. Food databases are filled in one field at a time by different people, so a single wrong number can sit beside three right ones.",
      "It only offers \u2014 it never changes the number for you. High-fibre foods are legitimately a little out, and the label's own figure is what gets logged unless you tap the correction.",
    ],
  },
  {
    version: "1.431.0",
    date: "2026-09-02",
    changes: [
      "You can log half a meal or a meal and a half. Open a saved meal and there are three buttons \u2014 \u00bd\u00d7, 1\u00d7, 1\u00bd\u00d7 \u2014 above Log this meal, and the calories and macros on the sheet change with them, so what you see is what gets logged.",
      "It resets to a whole portion each time you open a meal, so it can never quietly log half of one because that is what you had yesterday.",
      "Scanning a label still logs one portion straight away without asking \u2014 that flow is for scanning and going.",
    ],
  },
  {
    version: "1.430.1",
    date: "2026-09-02",
    changes: [
      "Saving an RMR test now updates the Recommended calories on your Profile straight away. They briefly showed the previous resting rate before catching up.",
    ],
  },
  {
    version: "1.430.0",
    date: "2026-09-02",
    changes: [
      "Your ring's and chest strap's battery levels now show as small chips in the Home header, beside the weather. The ring's was only ever on the Health and More screens; the strap's was only ever shown for a moment while pairing and then forgotten.",
      "The strap chip keeps showing its last reading when the strap is off, dimmed, and a screen reader says how long ago it was seen \u2014 a chip that disappeared would read as \u0022no strap\u0022 rather than \u0022not connected right now\u0022, which is what a chest strap is most of the day.",
      "No chip for the scale: it has no way to report its battery at all yet.",
    ],
  },
  {
    version: "1.429.0",
    date: "2026-09-02",
    changes: [
      "A supplement can be taken more than once in a day now, and the day adds them up instead of keeping only the last one. Until now a day held a single record, so a second dose overwrote the first.",
      "Removing one dose leaves the others alone. Before this, unticking a supplement cleared the whole day.",
      "A supplement can carry the dates you started and stopped taking it. That is what lets a day with no record mean \u0022not taking it\u0022 rather than \u0022forgot to log it\u0022 \u2014 the two used to look identical, and a run of forgotten days would read as a run of zeros.",
      "Nothing on screen has changed yet: entering an amount, and attaching a supplement to a meal, come next.",
    ],
  },
  {
    version: "1.428.0",
    date: "2026-09-01",
    changes: [
      "Your meal plan now adjusts to what you have actually eaten. Log a big lunch and the meals still to come are scaled down to fit the rest of the day; eat light and they scale up. Each meal shows the new figure with the planned one beside it, so nothing is hidden and the plan itself is unchanged.",
      "The overshoot is spread across every remaining meal rather than taken out of the next one \u2014 taking a 700 kcal lunch entirely out of dinner is honest arithmetic and produces a dinner nobody eats.",
      "There is a floor. A meal that would drop under 250 kcal is left as planned instead, and the card says why \u2014 \u0022you're 400 kcal past today's target, so the remaining 3 meals are left as planned\u0022. A plan that tells you to eat 180 kcal for dinner gets ignored once and then always.",
      "Nothing is logged or saved by any of this. It changes what is suggested, not what you ate.",
    ],
  },
  {
    version: "1.427.0",
    date: "2026-09-01",
    changes: [
      "The speed on the guided-walk screen is now your speed right now, over the last twenty seconds. It was your average since the walk started \u2014 so twenty minutes in, speeding up or slowing down barely moved it, and the pacer bar could not react to a fast or slow block at all.",
      "Stopping at a crossing now reads Stopped. It never could before: standing still cannot drag a whole-walk average below the 1.5 km/h it takes to say so.",
      "The min/km figure beside it is unchanged and is now labelled avg, because it is still the average for the whole walk \u2014 that is the unit your splits are in. The two are different numbers on purpose.",
    ],
  },
  {
    version: "1.426.0",
    date: "2026-09-01",
    changes: [
      "Each goal on the Profile form now shows its recommended value, and one tap fills it in \u2014 steps, water and calories, plus protein, carbs and fat in Macro Targets. Under each one is where the number comes from, like \u002233 ml per kg of body weight, plus your activity bump\u0022.",
      "It also tells you when a goal already matches, which is the point: your steps goal was 7,000 \u2014 the sedentary figure \u2014 while your activity level said Moderate, whose target is 10,000. Nothing on screen said so.",
      "No AI is involved. The numbers come from the same calculation the AI recommendation starts from, so they are instant, free and the same every time \u2014 and if you have had a resting-rate test, the calorie figure uses it rather than an estimate. Get AI Recommendation still does its own thing.",
      "Sleep has no recommended value, because there is no formula behind one. It is left blank rather than guessed at, and the whole set hides until your height, birth year, sex, weight, activity level and fitness goal are all filled in.",
    ],
  },
  {
    version: "1.425.0",
    date: "2026-09-01",
    changes: [
      "The saved list is called My Foods everywhere now \u2014 the tab, the button that opens it, the toasts, the plan buttons. It was Meals in one place and My Meals in another, and half of what is in it is single foods anyway.",
      "The tabs are unchanged: Recent, My Foods and Search are still three separate lists.",
    ],
  },
  {
    version: "1.424.0",
    date: "2026-09-01",
    changes: [
      "Pressing back returns you to where you were on the page, instead of the top. It never did \u2014 the app scrolls an inner panel rather than the page itself, and nothing had ever saved that position.",
      "Arriving at a screen fresh still starts at the top, and if you start scrolling while it is settling, it leaves you alone.",
    ],
  },
  {
    version: "1.423.0",
    date: "2026-09-01",
    changes: [
      "The calorie line no longer calls your goal deficit part of your base rate. It read \u00221,264 base\u0022 when your resting base was 1,464 and 200 of that was the recomp target \u2014 which is why the number looked lower than your measured RMR. It now reads \u00221,464 base \u2212 200 for your goal\u0022, and the figures still add up to the same budget.",
      "On maintain there is no goal line at all, since the deficit is zero.",
      "The measured-RMR form says what the app does with the number: it re-scales the test onto your current lean mass rather than using it as entered, so the resting rate it works from drifts a little as your body composition changes.",
    ],
  },
  {
    version: "1.422.0",
    date: "2026-09-01",
    changes: [
      "Picking Full on a deload day now actually runs the full session. It never did \u2014 the toggle said \u0022Full \u00b7 Override\u0022 while nothing in the pipeline could remove a prescribed deload, so the weights stayed light whichever you picked.",
      "Every deloaded exercise goes back to the weights and sets it had before the deload, and those sets count toward your 1RM again.",
      "Where the prescription did not record the full numbers for an exercise, it stays deloaded and the card names it, rather than quietly reverting some exercises and not others.",
      "The prescription card says the override is on. It still shows the prescription as a deload, because it is \u2014 what changed is the session you are about to run.",
    ],
  },
  {
    version: "1.421.0",
    date: "2026-09-01",
    changes: [
      "The device consoles are listed in the admin console again. They were always routed there and always admin-only \u2014 what moved was the link, out to Settings \u2192 Developer, so going to the admin console and finding nothing was the whole problem.",
      "The Oura BLE screen is in the order the runbook uses instead of fourteen panels in the order they were written: check there is room, drain, confirm what landed, validate it, then the probes and the two things that write.",
      "Each section says when you would be on it, since a panel's title tells you what it reads and never when to read it.",
      "Settings \u2192 Developer keeps the app diagnostics \u2014 error log, AI usage, day review \u2014 and no longer lists the device screens as well.",
    ],
  },
  {
    version: "1.420.0",
    date: "2026-09-01",
    changes: [
      "Health, the day sheet, Profile details and Goals all show your DEXA-corrected body fat now. The correction already fed your calorie goal and protein target \u2014 the screens were still showing the scale's raw number, so the two disagreed with nothing to say which was which.",
      "The Body Fat card says why its number differs from the scale: the offset, and how many scans it came from. One scan is one comparison, not a settled calibration, so it says that rather than hiding it.",
      "Where a stretch of readings is on an instrument the scan does not cover, the card says how many of them are corrected, instead of letting the chart draw the changeover as an unexplained step.",
      "Logging body fat still starts from the scale's raw reading, not the corrected one \u2014 saving a corrected number back would overwrite the measurement for good.",
    ],
  },
  {
    version: "1.419.0",
    date: "2026-09-01",
    changes: [
      "The More page is grouped. It used to carry nine headings over one row each \u2014 an uppercase title and a bordered box to draw a single tappable line \u2014 which is most of why it read as long and empty at once. There are now two: Your setup and App.",
      "Report an Issue sits with Edit Profile and Sign Out at the bottom. It opens a sheet rather than going anywhere, so it no longer pretends to be a destination.",
      "Goals looks like the cards above it instead of borrowing the chrome of the rows below it. It still expands in place and every field is where it was.",
      "Every destination on the page is still reachable: profile details, program, DEXA & RMR, devices, settings, data & sync, about, and the admin console.",
    ],
  },
  {
    version: "1.418.3",
    date: "2026-09-01",
    changes: [
      "The temperature and UV pill on Home stays on one line. It was never moved \u2014 it was wrapping, because it was the only thing in that row allowed to give up space and a long date like \u0022Wednesday 30 September\u0022 uses all of it.",
      "A swipe-to-delete started at the very edge of the screen no longer risks changing tab at the same time.",
    ],
  },
  {
    version: "1.418.2",
    date: "2026-09-01",
    changes: [
      "A meal section holding just one combined meal no longer prints its macros and calories twice. The totals row underneath was counting ingredients rather than rows, so a three-ingredient meal on its own repeated the numbers the meal already showed.",
    ],
  },
  {
    version: "1.418.1",
    date: "2026-09-01",
    changes: [
      "Opening the app in the morning gives you the check-in again. If you left it open overnight it just resumed and never noticed the date had changed, so the prompt \u2014 and yesterday\u0027s ticks \u2014 stayed as they were. It now catches up the moment you look at it, with no restart and no loading screen.",
    ],
  },
  {
    version: "1.418.0",
    date: "2026-09-01",
    changes: [
      "Every step counts towards calories burned now, from the first one. The first 3,000 used to earn nothing \u2014 the resting figure already assumed a desk day\u0027s walking \u2014 so instead of skipping those steps, that walking is taken out of the resting figure and the steps are counted properly.",
      "A day at about 3,000 steps burns exactly what it did before; this changes how the number is split between resting and moving, not the total. A day with almost no walking now reads lower, which is the point \u2014 you were being credited for walking that did not happen.",
      "Your calorie target is unchanged. Only the burn breakdown moved.",
      "The screens no longer mention a 3,000-step threshold, because there is not one any more.",
    ],
  },
  {
    version: "1.417.0",
    date: "2026-09-01",
    changes: [
      "A setting you change now sticks, even if the app reloads before it reaches the server. It used to be overwritten by the server\u0027s older copy \u2014 and offline that happened on every launch, so the change never survived at all. Your other devices still pick it up as soon as there is a connection.",
      "The Kg / Lbs switch in Edit Profile is gone. It was never connected to anything: nothing in the app showed pounds, and the choice reset every time the sheet was reopened. Removed rather than left offering something it could not do.",
    ],
  },
  {
    version: "1.416.4",
    date: "2026-09-01",
    changes: [
      "You can change your password again. The Current password box was never being shown, so the save was rejected for a field that was not on screen \u2014 which meant an account with a password could not change it at all.",
    ],
  },
  {
    version: "1.416.3",
    date: "2026-09-01",
    changes: [
      "The calorie bar now says why movement has earned you nothing yet: steps only count above 3,000 a day. They always did \u2014 the sedentary base already assumes a desk day\u0027s walking, so counting every step would count it twice \u2014 but the screen never said so, which is why 1,196 steps beside \u0022nothing earned from movement\u0022 looked wrong.",
      "When movement has earned something, the bar breaks it down \u2014 workouts, activity and steps \u2014 instead of showing one figure.",
      "The \u0022calories out\u0022 explainer names the same 3,000 threshold instead of saying \u0022above a baseline\u0022.",
    ],
  },
  {
    version: "1.416.2",
    date: "2026-09-01",
    changes: [
      "Your goal weight is one number again. It was stored in two places — one edited on the profile sheet, one in the Goals section — and the Health page showed one of them while the nutrition coach was told the other. Both screens now read and write the same value, and nothing you had set was lost.",
    ],
  },
  {
    version: "1.416.1",
    date: "2026-09-01",
    changes: [
      "The \"Body temp elevated — rest or deload recommended\" prompt no longer fires while your temperature baseline is still off. It was reading the same number readiness was scoring 80/100 and reaching the opposite conclusion, because the baseline it compares against is not centred yet. It comes back on its own once the baseline settles — nothing to switch back.",
    ],
  },
  {
    version: "1.416.0",
    date: "2026-09-01",
    changes: [
      "Your personal details are one screen now — More \u2192 Profile details. Your name, biological sex, birth year and height were split between the Edit Profile sheet and the Goals section; they are together, and each one saves on its own.",
      "Weight and body fat appear there as your latest reading with the day it was taken, and a button to the Health page, rather than as boxes to type into. They are measurements, not profile settings.",
      "Goals still asks for height, birth year and sex before it will recommend anything, and now takes you to where they are edited instead of naming fields that are no longer on that screen.",
    ],
  },
  {
    version: "1.415.0",
    date: "2026-08-31",
    changes: [
      "Coach can now be opened for one subject at a time. Opening it from Nutrition gives it your meal plan, your intake and your targets — and not your training, so it stays on topic instead of wandering into your program. Ask it about a workout there and it points you at the right screen rather than guessing.",
    ],
  },
  {
    version: "1.414.2",
    date: "2026-09-01",
    changes: [
      "The quantity box on Assign to Meal is centred properly. It was pushed off-centre by the number spinner Chromium draws inside the box, and its text was rendering a size larger than the \u00d71/\u00d72 chips beside it.",
    ],
  },
  {
    version: "1.414.1",
    date: "2026-08-31",
    changes: [
      "The blank page after tabbing back into the app should now reload itself instead of staying blank. Android had been ending the app's display process to free memory, and nothing was set up to bring it back — the app is also now told to survive that rather than be shut down.",
      "And when it does happen it gets recorded, so there is finally something to look at. Nothing was being logged before, which is why the cause could only be guessed at.",
    ],
  },
  {
    version: "1.414.0",
    date: "2026-08-31",
    changes: [
      "Last night's sleep no longer looks final while it is still filling in. The ring delivers a night in batches, so the same night read 6 h 15 m and then 7 h 40 m four minutes later, with the 30-night average moving under it too. The app now knows which nights are still settling.",
      "Building a program takes your logged injuries into account. Every exercise that loads an injured area is removed before the coach sees the list, so it cannot pick one — and it says which area it worked around. The same applies when you ask the builder chat for a swap.",
      "If you mention an injury in the builder chat and none is logged, it now tells you to log it — otherwise the constraint only lasts for that conversation and your daily workout keeps prescribing the same movement.",
    ],
  },
  {
    version: "1.413.2",
    date: "2026-08-31",
    changes: [
      "Energy Balance now uses your measured resting rate instead of estimating one. It was predicting 1481 where your test says 1325, and that estimate was also the floor under the calibrated maintenance — so the calibration could not report a lower number even when your own data said so.",
      "The daytime stress strip and the stress number beside it are now the same calculation. They were two, and they disagreed about whether the day was stressful at all on six of the last eight days.",
      "Saving one profile field no longer erases the others. Accepting an activity-level recommendation would have wiped your name, height, date of birth and weight goal. It had not happened yet.",
      "Clearing a profile field now works: an empty height clears the height, where before it was indistinguishable from not touching it.",
    ],
  },
  {
    version: "1.413.1",
    date: "2026-08-31",
    changes: [
      "Scanning the same shared meal label twice no longer adds a second copy \u2014 it tells you the meal is already saved, with a Save a copy button if you want one anyway.",
    ],
  },
  {
    version: "1.413.0",
    date: "2026-08-31",
    changes: [
      "Body Battery and Readiness now each say what they are for, so they stop reading as the same number.",
      "Body Battery: energy left right now \u2014 it opens at your readiness and drains as you use it.",
      "Readiness: how your day is likely to go, set in the morning from last night's sleep and yesterday. It does not move as you use energy.",
    ],
  },
  {
    version: "1.412.0",
    date: "2026-08-31",
    changes: [
      "Your meal plan can now log the day for you: one tap on the plan card records every planned meal you haven't already logged or said no to.",
      "It only offers the meals whose time has come \u2014 press it at 9am and it logs breakfast, not tonight's dinner. On an earlier day it offers the lot.",
      "Meals you already logged, and ones you declined, are left alone.",
    ],
  },
  {
    version: "1.411.0",
    date: "2026-08-31",
    changes: [
      "The interval walk now shows your speed in km/h, with the min/km pace beside it.",
      "It also paces you: a bar under the timer tells you to walk faster on a fast block or ease off on a slow one, with green for on pace, amber for slightly out and red for well off.",
      "Set your own step-rate targets in the walk setup \u2014 a floor for the fast blocks and a ceiling for the slow ones.",
      "It paces by step rate when the chest strap is on, by speed when it isn't, and by heart rate indoors \u2014 and it always says which one it is using, so a late prompt is never a mystery.",
      "Stopping at a crossing now reads Stopped rather than counting as a perfect slow block.",
    ],
  },
  {
    version: "1.410.0",
    date: "2026-08-31",
    changes: [
      "The meal builder now starts with Recipe photo \u00b7 Recipe link \u00b7 Describe it, above the ingredient list. All three already worked \u2014 they were hidden inside the ingredient search box, so the URL option only appeared once you had already pasted a link.",
      "Describe it is new here: type what is in the meal and it works out the ingredients.",
      "The barcode scanner stays with the ingredient search, where it belongs \u2014 it adds one product, not a whole meal.",
    ],
  },
  {
    version: "1.409.0",
    date: "2026-08-31",
    changes: [
      "The Log Food, meal builder, meal detail, quantity and quick-edit pull-ups now carry the Nutrition tab's own background instead of a plain dark panel.",
      "This only shows if you have wallpapers turned on \u2014 More \u203a Settings \u203a Appearance. With them off the sheets look exactly as before, on purpose: a coloured sheet over a plain page would look worse than the plain one.",
      "Sheets in Health, Workout and More are unchanged.",
    ],
  },
  {
    version: "1.408.0",
    date: "2026-08-31",
    changes: [
      "A meal label can now be shared with someone. Pick the new Share code style and the whole recipe travels in the code \u2014 whoever scans it gets the meal added to their own app, with no account and no signal needed.",
      "Scanning a shared label saves the meal to your library rather than logging it, so it is there to cook again.",
      "The other label styles are unchanged and still print the ingredient list. Their code is a private bookmark that logs the meal on your own phone, and the label screen now says so \u2014 handing one of those to a friend never worked.",
      "Scanning a label that is not yours used to say the meal no longer exists, which was wrong. It now says it is not in your library and points at the shareable kind.",
      "Where a long recipe does not fit the code, the label says how many ingredients were grouped together. The calories and macros are always exact.",
    ],
  },
  {
    version: "1.407.1",
    date: "2026-08-31",
    changes: [
      "A barcode-scanned food now keeps the product picture from the barcode database instead of falling back to a placeholder tile. The picture was always being fetched — five layers between the scan and the saved food were dropping it.",
      "A barcode-scanned food is also recorded as scanned by barcode rather than by AI, which is what it had been labelled since the feature shipped.",
    ],
  },
  {
    version: "1.407.0",
    date: "2026-08-31",
    changes: [
      "A saved meal logged from the diary stays one row with its name and photo. It used to appear correctly and then break apart into its ingredients a moment later \u2014 the screen was overwriting its own grouping while refreshing.",
      "The Photo, Barcode and Describe buttons on Log Food are noticeably bigger, with larger icons.",
      "New is now the big button on the Meals list and deleting several meals is a small bin beside it, rather than the two competing for attention.",
      "The remove button on a meal photo moved out of the top-right corner \u2014 where it sat exactly where a close button would, so reaching to dismiss the sheet deleted the picture instead. It is a bin at the bottom now, and removing a photo can be undone.",
    ],
  },
  {
    version: "1.406.1",
    date: "2026-08-31",
    changes: [
      "Your calorie and protein goals, energy balance and body-composition snapshot now use a body fat corrected against your DEXA scan instead of the scale's own estimate — worth about 59 kcal/day at the measured 3.2-point gap",
      "The scale's raw reading is never overwritten: the correction is applied when a number is derived, so entering a second scan later re-corrects your whole history",
      "Readings from a scale the DEXA has not been compared against are left alone rather than corrected on a guess",
      "The corrected reading and the measured offset are now in the app's data, ready for the Health screen to show them — the screens themselves still display the scale's own number for now",
    ],
  },
  {
    version: "1.406.0",
    date: "2026-08-31",
    changes: [
      "You can now enter a DEXA scan or an RMR test \u2014 More \u203a Health \u203a DEXA & RMR results. Until now the app had nowhere to put either, so it was estimating your resting metabolic rate even if you had had it measured.",
      "A measured resting rate replaces the estimate in your calorie target. On the owner's own test that is 1328 rather than 1485, and a daily budget about 188 kcal lower \u2014 the app was not doing the arithmetic wrong, it was being handed a prediction that ran high.",
      "A scan's body-fat percentage is what your scale gets calibrated against, so entering one makes every later weigh-in read closer to the truth.",
    ],
  },
  {
    version: "1.405.1",
    date: "2026-08-31",
    changes: [
      "Sheets that open over a screen \u2014 End of Day, the morning check-in, Log Food \u2014 no longer announce their own title twice to a screen reader. Nothing looks different; it was being said once as the panel's name and again as its heading.",
    ],
  },
  {
    version: "1.405.0",
    date: "2026-08-31",
    changes: [
      "The ready screen before each exercise now shows the movement. The clip plays beside the exercise name, and tapping it opens a bigger one \u2014 the warm-up screen has already downloaded it, so it appears straight away and still plays with no signal.",
      "It costs nothing on screen: the set targets that used to be cut off behind the buttons now fit.",
    ],
  },
  {
    version: "1.404.3",
    date: "2026-08-31",
    changes: [
      "AI program generation no longer silently drops exercises whose name it phrased differently — \"Barbell Deadlifts\" now matches the library's \"Barbell Deadlift\" instead of vanishing from the session",
      "Generated exercises are saved under the library's own name, so a lift keeps its 1RM and PR history",
    ],
  },
  {
    version: "1.404.2",
    date: "2026-08-31",
    changes: [
      "Voice logging understands how people actually say a set. \u201c60 for 6\u201d, \u201c60 kg for 6\u201d and \u201c60 times 6\u201d all log 60\u00a0kg for 6 reps now \u2014 before, only \u201cby\u201d, \u201cat\u201d and \u201cx\u201d worked, and anything else was heard perfectly and then thrown away.",
      "When it genuinely cannot make sense of what you said, it says so and gives an example instead of just repeating your words back in red. The example is also on the button now, so the phrasing no longer has to be guessed.",
    ],
  },
  {
    version: "1.404.1",
    date: "2026-08-30",
    changes: [
      "The day view now shows the night\u2019s body temperature. The deviation from your usual sits beside it only once that baseline is trustworthy \u2014 right now every night reads warm because the baseline is about 0.36\u00a0\u00b0C low, which is the same reason readiness stopped scoring temperature at all, so showing it would mean printing a number the app itself will not use.",
    ],
  },
  {
    version: "1.404.0",
    date: "2026-08-31",
    changes: [
      "Delete on a swiped row works on the first press. The row is still sliding for a fifth of a second after you let go, and a tap in that window landed on the row instead of the button \u2014 which is why waiting a moment worked and tapping straight away did not.",
      "The meal builder can scan a barcode. Log Food could already; the screen where you actually build a meal could not, so a packet ingredient had to be typed out.",
      "Log Food's \u201cSingle foods\u201d tab is now called \u201cSearch\u201d, because it reaches the food database and not just foods you have logged. The Meals box says \u201cFilter your meals\u201d, since that one only narrows the list you already have.",
      "Full-height sheets leave real room under their buttons instead of sitting them on the gesture bar.",
    ],
  },
  {
    version: "1.403.0",
    date: "2026-08-31",
    changes: [
      "A meal you logged is one row in the diary again, headed by the meal's own name and picture, instead of one row per ingredient. An AI-logged breakfast used to fill the whole meal section; tap the row to open it and the ingredients are still all there.",
      "Two helpings of the same meal on one day stay two rows \u2014 they are two helpings, and merging them would report one.",
    ],
  },
  {
    version: "1.402.1",
    date: "2026-08-30",
    changes: [
      "A baseline test is no longer cut to half weight during a deload week. It was being prescribed light and then recorded as a genuine max attempt \u2014 the 1RM estimate and personal records both treat a baseline that way on purpose \u2014 so every baseline taken in a deload week understated you permanently. A per-exercise deload the coach applies for soreness is unchanged: that one already keeps its result out of your records, so there was nothing to reconcile.",
    ],
  },
  {
    version: "1.402.0",
    date: "2026-08-30",
    changes: [
      "A meal's photo can be added from the meal itself. That screen had an \u201cAdd a photo\u201d band that was not a picker \u2014 it just opened the editor, where the real control sat as a small tile below \u201cAdd ingredient\u201d at the bottom of a scroll.",
      "The editor's picker moved to the top of that screen and is now the same size, so the photo is in the same place whichever way you got there.",
    ],
  },
  {
    version: "1.401.0",
    date: "2026-08-30",
    changes: [
      "The quantity sheet is laid out the way you picked. The srv/g toggle moved to a narrow column beside the \u2212 and + buttons, so the quick-amount buttons now span the full width; the calorie total sits on its own as the biggest number on the sheet; and the macros are three labelled tiles \u2014 Protein, Carbs, Fat \u2014 instead of P/C/F.",
      "An ingredient inside a meal now says just its weight, like \u201c1000 g\u201d. It used to say \u201c8 servings \u00b7 1000 g\u201d, which meant \u201cserving\u201d described two different things one line apart from the meal's own portions.",
    ],
  },
  {
    version: "1.400.0",
    date: "2026-08-30",
    changes: [
      "Adding a photo to a meal works on the phone again. Choosing a picture did nothing at all \u2014 the app was blocking its own image data on the way from the camera, and the failure was being treated as if you had cancelled the picker, so there was never even an error to report.",
      "And if a photo does fail now, it says so instead of quietly doing nothing.",
    ],
  },
  {
    version: "1.399.0",
    date: "2026-08-30",
    changes: [
      "Your settings follow your account. Home widgets and card colours, the section order and what you have hidden, the score-ring style, the weight window, the brand colour, the meal-label style, rest duration, food region and the reminder toggles are all saved to your account now \u2014 so a fresh install, or opening the app on another device, starts with the choices you already made instead of the defaults.",
      "One exception, on purpose: the background and wallpaper settings still stay on the device they were chosen on.",
    ],
  },
  {
    version: "1.398.0",
    date: "2026-08-30",
    changes: [
      "Swipe a logged food to the left and a Delete appears, the same way it already works on your saved meals. It still asks before it removes anything, and the bin inside the entry is unchanged \u2014 the swipe is a shortcut, not the only way.",
      "Swiping a food row no longer changes the day underneath it. On any past day the same drag was moving the diary forward at the same time.",
    ],
  },
  {
    version: "1.397.5",
    date: "2026-08-30",
    changes: [
      "A weigh-in taken in socks no longer skews your numbers. When the scale cannot get skin contact it reports no impedance at all, and the body-fat estimate falls to its lowest possible value \u2014 3%, which is below what a human body can be. One such reading is in your history, and it was being treated as real: it put lean mass at 97% of bodyweight, added a 17\u00a0kg spike to the lean-mass chart, and would have inflated the day\u2019s calorie budget by roughly 277\u00a0kcal. Readings outside a physiologically possible range are now ignored everywhere a body-fat percentage is used, rather than at the scale alone.",
    ],
  },
  {
    version: "1.397.4",
    date: "2026-08-30",
    changes: [
      "The \u201cDownload Android App\u201d link on the home screen is easier to hit \u2014 it was a third shorter than the minimum this app holds every other control to.",
    ],
  },
  {
    version: "1.397.3",
    date: "2026-08-30",
    changes: [
      "The Heart Rate tile on Home now shows last night\u2019s resting heart rate and how far it is from your usual, instead of a seven-day average shown as a bare number. The average moved about half a beat a night and stood still on most days, so the tile rarely told you anything had changed; last night\u2019s value moves around two and a half. And \u201c50 \u00b7 \u22127 vs usual\u201d says something \u2014 a number on its own does not, unless you happen to remember what your usual is.",
    ],
  },
  {
    version: "1.397.2",
    date: "2026-08-30",
    changes: [
      "A supplement log now remembers the dose it was taken at. Changing a supplement\u2019s dose used to rewrite every log you had already made \u2014 raise it from 2 mg to 4 mg and last month read 4 mg too, which for anything you are titrating erases the schedule you were trying to keep. Past entries now stay at what you actually took. Nothing to set up: it works with the dose you have already typed in.",
    ],
  },
  {
    version: "1.397.1",
    date: "2026-08-30",
    changes: [
      "The 1RM trend on an exercise's history and the trend on a health metric are drawn by the same chart component as everywhere else in the app. Small changes come with that: the ring around the newest point is gone, and the earlier points are no longer faded. Both charts now use their full height, so a small change \u2014 half a kilo of body weight, say \u2014 shows at its real size instead of being flattened.",
    ],
  },
  {
    version: "1.397.0",
    date: "2026-08-30",
    changes: [
      "The macro ring on Nutrition and on Home started filling from the nine o'clock position instead of the top. Both start at twelve now.",
      "Collapsing a meal on the Nutrition day no longer hides its protein, carbs and fat \u2014 a collapsed meal keeps a summary line with its calories and macros, which is the point of collapsing it.",
      "\u201cMy Meals\u201d now spans the full width, instead of sitting beside an empty gap.",
      "The sheets that slide up from the bottom \u2014 logging food, editing a meal, choosing a portion \u2014 had their contents pressed almost against the edges of the screen. They now have the same margin as the rest of the app.",
      "On the Log Food screen: the Photo, Barcode and Describe buttons are bigger, the \u201cDescribe or enter\u201d panel fills the space it is given rather than a corner of it, and Photo opens the camera straight away instead of asking first \u2014 choosing an existing picture is still there, just below.",
      "The \u201cSelect\u201d button on your meals is now called \u201cDelete meals\u201d, because deleting is the only thing it has ever done.",
    ],
  },
  {
    version: "1.396.0",
    date: "2026-08-30",
    changes: [
      "Log Food \u2192 Single foods now searches the food database, not just foods you have already logged. Before this, adding something you had never eaten meant building a whole meal around it, because the database was only reachable from the meal builder. Database results appear under their own heading so you can tell them from your own foods, they carry the warning when a product's macros and calories disagree, and tapping one saves it to your foods and goes straight to the portion step.",
      "The search box on that tab no longer disappears when the list is empty \u2014 which was exactly when it was most useful. A search that finds nothing now says so and offers to clear itself, instead of showing the first-run message over a query you could not see.",
    ],
  },
  {
    version: "1.395.8",
    date: "2026-08-30",
    changes: [
      "The buttons on a pending weigh-in work again. When the scale staged a reading because it looked unlike you, neither \u201cNot me\u201d nor confirming it did anything at all \u2014 both were rejected before they reached anything, and the screen said nothing, so it looked like a dead button rather than an error. Dismissing now removes the reading and confirming now files the weight, and a failure says so instead of staying silent.",
    ],
  },
  {
    version: "1.395.7",
    date: "2026-08-30",
    changes: [
      "A meal plan built entirely from meals you had already chosen \u2014 whether you pinned them yourself or they came from your saved meals \u2014 no longer fails when the recipe generator is unavailable. It was still asking for a plan it did not need, so an outage broke a plan that required nothing from it. Plans like that are now named after their own meals and put together instantly.",
    ],
  },
  {
    version: "1.395.6",
    date: "2026-08-30",
    changes: [
      "Your saved meals are now listed by what you have eaten most recently, rather than by when you created them. Meals you have never eaten stay where they were, near the top if you saved them recently, so a new one does not disappear before you have used it once.",
    ],
  },
  {
    version: "1.395.5",
    date: "2026-08-30",
    changes: [
      "Deleting a logged food no longer brings it back. The entry vanished, reappeared a moment later, and only went for good once you left the screen \u2014 because the delete was still queued to send, so the copy on the server was still there and the app trusted it. It now knows which deletions are still in flight and stops them being undone.",
    ],
  },
  {
    version: "1.395.4",
    date: "2026-08-30",
    changes: [
      "The Voice button on the workout screen is back. It had not been broken \u2014 it was not being drawn at all on the phone, because the code that checks whether speech recognition is available never finished running. Nothing reported it: the button was simply absent, and the failure cannot happen in a browser, so every automated check passed. A new build check now looks for the same mistake anywhere else in the app.",
    ],
  },
  {
    version: "1.395.3",
    date: "2026-08-30",
    changes: [
      "Logging a food you have already saved now reuses the one you have instead of adding a second copy to My Foods. Nine percent of the list had become duplicates \u2014 the same ready meal appearing three times \u2014 because nothing had ever checked. It only merges rows that match exactly: the same name, brand, serving size and macros. Two entries for the same food at different serving sizes, or two that disagree about the calories, are both left alone, because guessing which one you meant would change what your past meals say.",
    ],
  },
  {
    version: "1.395.2",
    date: "2026-08-30",
    changes: [
      "Internal: a check on the step-goal screen had been failing for days on a stale test database, and was recorded as simply being too slow to finish. It was not \u2014 the row it looks for could not appear at all, because the sample data stops on the day it was created. The check now supplies what it needs, and the note explaining the failure has been corrected rather than left to mislead the next person.",
    ],
  },
  {
    version: "1.395.1",
    date: "2026-08-30",
    changes: [
      "The Colmi ring now syncs itself while the app is open \u2014 on opening it, when you come back to it, and every half hour \u2014 so a day no longer depends on remembering to press the button. Four of its measurements are only ever offered for the day you ask on, so an evening that was never synced lost them for good. Pressing Sync by hand still works and now says so if one is already running.",
    ],
  },
  {
    version: "1.395.0",
    date: "2026-08-30",
    changes: [
      "The Coach can now ask a question with more than one answer \u2014 tick the ones that apply and hit Continue, or tap Select all when they all do. It also knows the grocery stores, staple ingredients and dietary restrictions the app already holds, so it offers them instead of typing them out, which is a list you would otherwise be waiting on it to write.",
    ],
  },
  {
    version: "1.394.1",
    date: "2026-08-28",
    changes: [
      "Colmi heart rate was being stored ten hours late, which is why most of it vanished and the rest looked wrong. The ring is asked for a day using local wall-clock time, it repeats that back, and the reply was being read as a real time \u2014 so a day the ring recorded from 6:50 am to 8:50 pm was filed as 4:50 pm to 6:50 the next morning. Everything past the current moment was thrown away as impossible. What survived were morning readings wearing evening timestamps, which is what made the ring look 15 beats high against the Oura. The readings stored under the old times have been removed; sync once and the days come back correctly.",
    ],
  },
  {
    version: "1.394.0",
    date: "2026-08-27",
    changes: [
      "The end-of-day review now shows you the day before it asks how the day felt. Everything the day screen draws \u2014 your sessions, walks, energy in and out, sleep, heart rate and body numbers \u2014 is the first step of the wrap-up, so you are answering with the day in front of you rather than from memory.",
      "It is three steps instead of one long scroll: the day, anything you missed, then how it felt. The middle step is skipped entirely once every meal has something logged against it, rather than showing you an empty question.",
      "Your heart rate through the day now says its low and its high beside the trace. They are labelled as 15-minute averages, because that is what the trace is built from \u2014 a brief resting dip or a workout peak is smoothed, so calling them your lowest and highest would overstate what the app can actually see.",
    ],
  },
  {
    version: "1.393.1",
    date: "2026-08-27",
    changes: [
      "Internal: three checks on the Nutrition energy card were still looking for wording the card stopped using when it was redrawn. Two of them were failing loudly; the third was a check that the macro targets scale with what you burn, and it had quietly stopped being able to fail at all. All three are fixed, and the last one is proven to catch the bug it was written for.",
    ],
  },
  {
    version: "1.393.0",
    date: "2026-08-27",
    changes: [
      "The end-of-day review has one home now. Home\u2019s \u201cYour day in review is ready\u201d banner used to open a shorter version of it that only Home had, while the End of Day button on Nutrition opened the full one. There is one review, it lives on Nutrition, and both routes reach it.",
      "The bedtime and Sunday reminders now open the thing they are reminding you about. Tapping either used to drop you on Home to go find the right banner \u2014 the evening one opens the day review, the weekly one opens your week in review already unfolded, even if you dismissed that banner earlier.",
      "Fixed: if the day\u2019s written summary failed to generate, it simply was not there \u2014 indistinguishable from a quiet day. It now says it could not be written.",
    ],
  },
  {
    version: "1.392.0",
    date: "2026-08-27",
    changes: [
      "The Colmi ring now keeps every frame it sends, exactly as it sent it, before anything is read out of it. 119 of 140 heart-rate readings a day were being discarded as impossible and nothing recorded what they were \u2014 so whether they are sensor noise or a misread could not be answered, and each day spent answering it was a day of history that could not be recovered. Now it can be: a fix to how the ring is read applies to everything already recorded, not just to what comes after.",
    ],
  },
  {
    version: "1.391.0",
    date: "2026-08-27",
    changes: [
      "The top of Nutrition is one card now, matching the mockup: your calories in a ring on the left, what's left beside it, and protein, carbs and fat as three columns with their share of what you've eaten. The on-track band and the eaten/burned/net detail are still there, below in the same card. Nothing about the numbers changed \u2014 the big one is no longer coloured red, because \u201cwell under\u201d at 10 in the morning is not a verdict.",
    ],
  },
  {
    version: "1.390.3",
    date: "2026-08-27",
    changes: [
      "The Colmi sync now says how many readings the server kept, not just how many it read and how many were new. 223 read reaching 17 rows has two explanations \u2014 readings rejected as implausible, or readings it already had \u2014 and two numbers could not tell them apart.",
    ],
  },
  {
    version: "1.390.2",
    date: "2026-08-27",
    changes: [
      "The Colmi ring's sync detail now says how its heart-rate packets are numbered. Heart rate started arriving in the last release and most of it is still being discarded \u2014 122 readings reaching 7 rows \u2014 which happens when packets land on the same timestamps instead of in sequence. This says which, rather than leaving it to be inferred from row counts.",
    ],
  },
  {
    version: "1.390.1",
    date: "2026-08-27",
    changes: [
      "The Colmi ring's heart rate now arrives. The ring sends a day of readings split across 26 packets, and only the second one says what time the series starts \u2014 so the other 24 were being thrown away for lack of a clock, and the two that were kept covered the 45 minutes after midnight, where there is never a reading to find. The whole day is read now, at whatever interval the ring says it is using.",
      "Forgetting the Colmi ring asks first. It sits next to the button you press on every visit, and undoing it means having the ring in your hand.",
      "The ring's sync detail no longer reports frames it could not read when it could. Two of them were the ring saying \u201cno more activity history\u201d, which is an answer rather than a failure.",
    ],
  },
  {
    version: "1.390.0",
    date: "2026-08-27",
    changes: [
      "Build a meal from a picture of a recipe. In the meal builder, tap \u201cBuild from a recipe picture\u201d and hand it a screenshot of an ingredient list \u2014 or a photo of the ingredients laid out \u2014 and every ingredient is added at its own weight and saved to your foods. This is for the case a link cannot cover: a search-results page that shows you the recipe but gives you nowhere to copy it from.",
      "It asks how many the recipe makes rather than guessing. A picture never says, so assuming one portion would quietly multiply everything you logged from it \u2014 set the portions and watch the per-portion calories fall until the number looks right.",
    ],
  },
  {
    version: "1.389.1",
    date: "2026-08-27",
    changes: [
      "Internal: a test that stubbed a network call was racing the app\u2019s own offline worker, so it passed or failed depending on timing rather than on anything being broken. The suggested cause turned out to be wrong \u2014 testing it is what found the real one \u2014 and the rule that prevents it is now checked automatically rather than only written down.",
    ],
  },
  {
    version: "1.389.0",
    date: "2026-08-27",
    changes: [
      "A meal plan can build itself from meals you already have. Turn on \"Use my saved meals\" when making a plan and it fills a slot from your library whenever one fits, writing something new only when none does. Ticking a meal still forces it in \u2014 the toggle is the looser question, and the wording now says which is which.",
      "Each meal in a new plan says where it came from: kept because you asked for it, chosen from your library, or written for the slot. A library pick says which macro it matched on, and a slot that got something new says whether your meals were even searched \u2014 \"none of yours fitted here\" and \"the library had no say\" are different answers.",
      "Replacing a meal now offers one of yours before offering something new. Picking from your library is instant and free; the AI option is still there for when nothing of yours suits the slot.",
      "Fixed: lowering the meals-per-day after choosing meals to keep silently dropped the ones that no longer fitted. It now names them and asks which to keep \u2014 nothing is deleted, and the ones you drop still steer what the plan suggests.",
    ],
  },
  {
    version: "1.388.2",
    date: "2026-08-27",
    changes: [
      "Heart rate now syncs from the Colmi ring. The request was missing the day it was asking for, and the ring answers a command it does not understand with silence rather than an error \u2014 so every other measurement appeared and heart rate never did. The ring card also shows how many frames the ring actually sent, under \u201cSync detail\u201d, and the ring is given longer to answer, because its history arrives in bursts and cutting the wait short looks identical to having no history.",
    ],
  },
  {
    version: "1.388.1",
    date: "2026-08-26",
    changes: [
      "Internal: test cover for the meal library when it is empty. The \"Build your first meal\" button was fixed in the last release without ever being reproduced \u2014 running it against the old code turned out to leave the button silently dead rather than showing an error, which is exactly the kind of thing that gets reported as \"nothing happens\".",
    ],
  },
  {
    version: "1.388.0",
    date: "2026-08-26",
    changes: [
      "A saved meal can say which meals of the day it suits. Tap Breakfast, Lunch, Dinner or any meal type you have set up, in the meal builder, and a meal plan will only put it in those slots. Leave them all untapped and it stays usable at any meal \u2014 that is the default, so nothing you already have changes.",
      "Fixed: saving from the meal builder skipped the \"you already have this meal\" check entirely. The button was handing the save the click itself instead of your answer, so every save looked like an overwrite of a meal you had already chosen \u2014 which meant the question from the last release was never actually asked.",
    ],
  },
  {
    version: "1.387.0",
    date: "2026-08-26",
    changes: [
      "Saving a meal you already have now asks instead of quietly adding a second copy. Same name and matching macros is what it looks for \u2014 both, so a protein shake is not mistaken for a different one, and a slice is not mistaken for the loaf. You choose: update the one you have, or keep both. Updating keeps the meal\u2019s identity, so a label you have already printed and stuck on a container still scans.",
      "Importing a multi-dish recipe page twice no longer adds every dish again. Dishes you already have come back unticked and say so, and you can tick one to keep a copy anyway.",
    ],
  },
  {
    version: "1.386.0",
    date: "2026-08-26",
    changes: [
      "Build a Meal takes a recipe link. Paste an https address into the ingredient search and the whole recipe is imported \u2014 every ingredient at its own weight, each one saved to your foods so you can use it again. This was already possible inside the meal-plan wizard; it is now reachable without starting a plan.",
      "A link to a page with several dishes asks which ones you want. Each dish you keep becomes its own saved meal, so a \"five weeknight dinners\" page gives you five meals you can log separately rather than one that nobody eats. Nothing is added to your foods until you choose.",
      "A recipe page that never says how many it serves now says so, in the builder, next to the field that sets it \u2014 those ingredients are the whole batch, and saving them as one portion would have quietly multiplied everything you logged from it.",
      "The ingredient search says what its first list is: Recently used before you type, Your foods after. The list was always there; nothing named it.",
    ],
  },
  {
    version: "1.385.0",
    date: "2026-08-26",
    changes: [
      "Log Food is one screen now. It used to ask \"how would you like to log food?\" and show five tiles before showing any food at all; it opens on your food instead, with Recent, Meals and Single foods as tabs, and Photo, Barcode and Describe-or-enter as a row above them. Describe and manual entry were two separate tiles leading to two separate screens \u2014 they are one panel with both visible, because which one you want is not something you can decide before seeing the fields.",
      "Saved meals and single foods are two lists again, side by side as tabs. Merging them put a recipe you built and a single ingredient in the same list, which made \"log this\" mean two different things depending on the row. The names say which is which now rather than both starting with \"My\", and the button on the Nutrition screen is My Meals, which is where it takes you.",
      "One fewer screen to back out of: opening a meal from Log Food is two layers deep rather than three, so the back gesture gets you out in two presses.",
    ],
  },
  {
    version: "1.384.0",
    date: "2026-08-26",
    changes: [
      "You can now pair a Colmi smart ring under More \u2192 Devices, alongside your Oura ring and chest strap. It records heart rate, steps, sleep stages, blood oxygen, HRV, stress and skin temperature \u2014 several of which no other device you own reports. The app switches on each of those measurements when it syncs and shows you which are recording, because a ring with one switched off collects nothing and looks exactly like a ring you forgot to wear. Everything it collects is kept separately and compared against your other devices: it does not change your readiness, sleep or any other score. Syncing is manual for now \u2014 open Devices and tap Sync now. If the ring has been sitting still it puts its sensors to sleep and will not answer, so wear it or put it on the charger first.",
    ],
  },
  {
    version: "1.383.6",
    date: "2026-08-26",
    changes: [
      "The day-review screen can now tell you why a saved score and a fresh one disagree. Each part of a readiness score is stored next to the measurement it came from, so the screen can say whether the score changed because the underlying night's data was rewritten later, or because the scoring itself was recalibrated \u2014 two different things that used to look identical. Days scored before today can't be checked this way and are now labelled as such rather than quietly passing. No score changes.",
    ],
  },
  {
    version: "1.383.5",
    date: "2026-08-26",
    changes: [
      "Food-database results in the meal builder now match every other food list in the app \u2014 same row, calories in their own column so a list of them lines up. The warning on products whose macros and calories disagree stays where it was, in the row and in words: those are exactly the rows where you want to read the numbers and judge for yourself. Tapping a result still adds it; the separate + button is gone because the tap was always the add.",
    ],
  },
  {
    version: "1.383.4",
    date: "2026-08-26",
    changes: [
      "The Coach will no longer suggest swapping an exercise unless you ask it to. Swapping changes your program rather than just today's workout \u2014 it applies to every future run of that session and your progression history on the old lift stops advancing \u2014 and the confirmation now says so before you accept, and points you at the swap inside the workout for a one-off change.",
    ],
  },
  {
    version: "1.383.3",
    date: "2026-08-26",
    changes: [
      "The app now records how long it takes to open, so \"it feels slower lately\" can be checked against numbers instead of memory. Each load is timed and kept for two weeks, and the report separates loads that had to download the app fresh from ones that opened from the phone's own copy \u2014 those are very different, and mixing them would hide a real slowdown. The timing is sent in the background and can never slow down or interrupt what you are doing.",
    ],
  },
  {
    version: "1.383.2",
    date: "2026-08-26",
    changes: [
      "Scanning the barcode of something with no calories \u2014 sparkling water, a diet drink, sugar-free gum, most supplements \u2014 said the product was not found. It was found; the scanner had no way to tell \"this product has zero calories\" apart from \"this product has no calorie information\", so it treated the first as the second. Those are now different things, and a calorie-free product scans and logs like any other. A barcode with genuinely no nutrition data still reports as not found.",
    ],
  },
  {
    version: "1.383.1",
    date: "2026-08-26",
    changes: [
      "Deleting a food from your day works again. Tapping the bin brought up the \u201cDelete food log?\u201d confirmation and then closed it in the same instant, so there was nothing left to tap and the food stayed put. The cause was in how the app handles the Android back gesture: closing one screen while opening another made the new one mistake the old one\u2019s exit for a back press and shut itself. That affected every place in the app where one screen closes as another opens, not just this delete.",
    ],
  },
  {
    version: "1.383.0",
    date: "2026-08-26",
    changes: [
      "Scanning a barcode now saves the product's picture along with its nutrition, so a food can show what it is instead of a blank tile. The picture is stored on your device rather than fetched each time, which means it still shows with no signal. It comes from the same lookup that already reads the nutrition, so a scan is no slower, and a food with no picture available saves exactly as before. Nothing displays these yet \u2014 that is the next piece.",
    ],
  },
  {
    version: "1.382.2",
    date: "2026-08-26",
    changes: [
      "Closed a way the app could have thrown away your whole sleep-and-recovery history. Rebuilding that history from scratch is a manual action, and if the rebuild found nothing to write \u2014 a bad decode, too narrow a range \u2014 it cleared the stored history first and then quietly did nothing, reporting success. It now leaves what is stored alone unless it has something to replace it with, and the clear-and-rewrite happens as one step, so a rebuild that fails partway can no longer leave you with an empty history. Nothing you see changes; this had not happened.",
    ],
  },
  {
    version: "1.382.1",
    date: "2026-08-26",
    changes: [
      "Fixed a class of silent data loss when the app saves several records at once. If a single batch happened to name the same thing twice \u2014 the same heart-rate instant, the same day's weight, the same set number \u2014 the database rejected the entire batch rather than just the repeat, so everything else in it was thrown away too. This had already cost thousands of heart-rate readings. Repeats are now merged before the save at every place that writes in batches, so one duplicate can never take its neighbours down with it.",
    ],
  },
  {
    version: "1.382.0",
    date: "2026-08-26",
    changes: [
      "My Meals and your food library are one list now, called My Foods. They held different things \u2014 saved recipes in one, single foods in the other \u2014 but nothing on screen said so, so which one a thing was in came down to how it had been added. One list, newest first, with both kinds in it: tap a meal to open it, tap a food to pick a portion and log it. Log Food reaches it from a single My Foods tile instead of separate History and Saved Meals tiles.",
      "Fixed the Android back gesture closing two screens at once when three were stacked \u2014 opening a meal from My Foods inside Log Food and pressing back dropped you out of Log Food entirely instead of back to the list.",
    ],
  },
  {
    version: "1.381.3",
    date: "2026-08-26",
    changes: [
      "The daily health insight now judges your training against the last four weeks instead of the last one. It was reading a single week and calling that your typical session, so a quiet week with two heavy days could set the bar for what counts as normal \u2014 and the acute-vs-chronic load figure it was meant to weigh could never be worked out at all from that little history. The week-by-week numbers it quotes are unchanged.",
    ],
  },
  {
    version: "1.381.2",
    date: "2026-08-26",
    changes: [
      "Fixed a record-keeping bug behind the health scores: each score is stamped with which version of its model produced it, and one part of the app was overwriting the whole stamp instead of just its own entry \u2014 so a readiness stamp was erased whenever the body-composition figures were rebuilt for that day. Nothing you see changed, but comparisons across a model change are trustworthy again, which is what the stamp is for.",
    ],
  },
  {
    version: "1.381.1",
    date: "2026-08-26",
    changes: [
      "Foods with no calories can be logged again \u2014 supplements, water, black coffee, plain tea, diet drinks, sugar-free gum, sweetener and most spices. The Next button was refusing anything that came back as zero calories, including scans the AI had read perfectly well as calorie-free, and it did not say why it was greyed out. A name is now the only thing it asks for, and if that is what is missing it tells you.",
    ],
  },
  {
    version: "1.381.0",
    date: "2026-08-26",
    changes: [
      "The meal builder now keeps the batch totals pinned above Save meal \u2014 calories, protein, carbs, fat and what one portion works out to \u2014 so they stay on screen while you are editing the ingredients that change them, instead of scrolling away exactly when you need them. The meal name is edited straight from the header with the pencil beside it rather than in a separate field, and adding an ingredient or a photo are two buttons at the end of the list.",
    ],
  },
  {
    version: "1.380.0",
    date: "2026-08-26",
    changes: [
      "Meal photos are finally visible. You could take one and it was saved and synced, but nothing anywhere displayed it \u2014 it has been that way since the picker was added. Every meal now shows a small tile: your photo if it has one, and a food icon if it does not, so the list lines up either way instead of some rows having a picture and others nothing.",
    ],
  },
  {
    version: "1.379.0",
    date: "2026-08-26",
    changes: [
      "The end-of-day check-in can now see what the app already told you that morning, and is told not to reverse it without saying so. Previously each piece of coaching was written from its own slice of the day with no knowledge of the others \u2014 so on one occasion the morning advised keeping intensity low on a raised temperature, and that evening the digest cheered the two sessions that followed and said to keep the same energy tomorrow. The digest now reads the day's readiness, sleep, heart-rate and activity notes before it writes. It may still disagree with them, since by evening it knows more; what it can no longer do is disagree silently.",
    ],
  },
  {
    version: "1.378.0",
    date: "2026-08-26",
    changes: [
      "Tapping a saved meal now opens the meal itself instead of unfolding the row: a full screen with its photo, the calories for one portion, protein/carbs/fat as a share and in grams, and the ingredient list at the amounts the whole batch actually contains. Log this meal, the label, edit and delete all live there. Swiping a row still gets you to label, edit and delete quickly, and delete now always asks first \u2014 it opens the meal with the confirmation showing rather than deleting straight off the swipe.",
    ],
  },
  {
    version: "1.377.0",
    date: "2026-08-25",
    changes: [
      "The app is now dark all the time. It used to follow the phone's own light/dark setting, so switching the S25 to light — or letting it switch itself on a schedule — turned the whole app light, which nobody had asked for and which no screen was designed against. One design, one theme. The accent colour you pick is unaffected.",
    ],
  },
  {
    version: "1.376.0",
    date: "2026-08-25",
    changes: [
      "My Meals now reads as a list rather than a stack of cards: one grouped panel where each meal is a single line \u2014 its name, what is in it, and its calories lined up in a column down the right \u2014 with a count above and the search box always there. Label, edit and delete have moved onto a left swipe of the row; tapping a meal still opens it for the ingredients, the macro split and Log this meal. The calorie figure is one portion, which the list now says outright for batch recipes.",
    ],
  },
  {
    version: "1.375.1",
    date: "2026-08-25",
    changes: [
      "Seven more exercises now record the muscles they actually work. A dumbbell or machine shrug counted only the traps, while the barbell version counts the traps, upper back and forearms; the glute bridges counted only glutes and hamstrings, while the barbell hip thrust also counts quads, lower back and adductors. Each row now matches the movement it mirrors, so the muscle heatmap and the weekly set tallies credit that work \u2014 on past weeks as well as new ones, because the tallies read the catalogue live rather than storing a copy.",
    ],
  },
  {
    version: "1.375.0",
    date: "2026-08-25",
    changes: [
      "Editing how much of a food you logged now looks and works like the meal builder's version: you can switch between servings and grams, the shortcuts are real amounts (1 srv, 2 srv, 3 srv, 100 g) instead of multipliers, protein/carbs/fat are colour-coded to match the row you tapped, and the amount itself is the biggest thing on the sheet rather than the same size as the plus and minus buttons.",
    ],
  },
  {
    version: "1.374.0",
    date: "2026-08-25",
    changes: [
      "The Nutrition day screen now follows its design: each meal is its own card with the meal name and its calorie total on a label above it, instead of every meal being a row inside one long box. The header is a single band \u2014 the date sits under the title where a static subtitle used to be \u2014 and the meal line is the name and one number, without the duplicated macro chips.",
    ],
  },
  {
    version: "1.373.0",
    date: "2026-08-25",
    changes: [
      "The Android back gesture now closes whatever sheet or dialog is on top, instead of navigating the page underneath away. It worked on five screens before and works everywhere now \u2014 including one press at a time when a sheet was opened from inside another, and on confirmations, where back cancels rather than confirms.",
    ],
  },
  {
    version: "1.372.0",
    date: "2026-08-25",
    changes: [
      "Scanning a photo or description that contains several meals \u2014 a week of meal-prep containers, a page with four recipes, or just \u201clunch was X, dinner was Y\u201d \u2014 now works out each meal separately instead of merging them all into one estimate. A single plated meal is still one meal however many things are on the plate. The app logs the first for now; the rest come through when Build a Meal gains the picker for them.",
    ],
  },
  {
    version: "1.371.0",
    date: "2026-08-25",
    changes: [
      "Today\u2019s Timeline on Home: tapping a workout or a walk now opens that day\u2019s detail screen, the same one the training calendar opens \u2014 the session with its exercises, sets, duration and calories, or the activity\u2019s own detail.",
    ],
  },
  {
    version: "1.370.2",
    date: "2026-08-25",
    changes: [
      "Five exercises recorded fewer muscles than the movement they mirror \u2014 a cable chest dip left out the shoulders, a dumbbell shoulder press the traps, a cable pulldown the upper back, a barbell shrug the upper back and forearms, and a barbell hip thrust the quads, lower back and adductors. They now match their siblings, so the muscle heatmap and the weekly set tallies count the work these lifts actually do, on past weeks as well as new ones.",
    ],
  },
  {
    version: "1.370.1",
    date: "2026-08-25",
    changes: [
      "The \u201cFinal readiness\u201d figure now says which band it is in \u2014 High, Moderate or Low \u2014 instead of relying on its colour alone.",
    ],
  },
  {
    version: "1.370.0",
    date: "2026-08-25",
    changes: [
      "Muscle Volume This Week now measures each muscle against its own effective and recoverable set ranges, scaled to your program\u2019s training goal, instead of one flat 10\u201320 band for everything \u2014 and says which side of the range you are on in words, not just colour.",
    ],
  },
  {
    version: "1.369.1",
    date: "2026-08-25",
    changes: [
      "The ring\u2019s on-device storage readout now says what its numbers mean \u2014 whether the store can actually be trimmed, whether it has outgrown the phone\u2019s backup limit, and whether the service is dropping data to save space \u2014 instead of leaving you to work it out from row counts.",
    ],
  },
  {
    version: "1.369.0",
    date: "2026-08-25",
    changes: [
      "The disk-reclaim button on the admin database card can now pick which table to compact, instead of only ever touching the ring\u2019s raw frames. It also reports how many live rows the table actually holds, so a big number next to a tiny row count reads as wasted space rather than real data.",
    ],
  },
  {
    version: "1.368.0",
    date: "2026-08-25",
    changes: [
      "You can undo a change AI Coach made to your programme. Open Coach \u2192 History and press Undo on the change; it reverts until you start your next workout, after which the app says so rather than quietly disagreeing with a session you have already done.",
    ],
  },
  {
    version: "1.367.1",
    date: "2026-08-25",
    changes: [
      "Three cards that used to disappear when their data failed to load now say so instead \u2014 most importantly the Oura ring section, which vanishing made look like the ring had never been connected.",
    ],
  },
  {
    version: "1.367.0",
    date: "2026-08-25",
    changes: [
      "Food rows in your diary are tidier \u2014 name, how much, calories \u2014 and tapping one opens the serving editor, which can now delete the entry too. The little pencil and bin on every row are gone; the meal\u2019s macro split still sits under its foods.",
    ],
  },
  {
    version: "1.366.0",
    date: "2026-08-25",
    changes: [
      "The rest of the Nutrition day screen is grouped the same way the meals are \u2014 today\u2019s energy is one block, and the week\u2019s chart sits with supplements. Across the whole change the page lost 140 px of empty gaps and is 111 px shorter.",
    ],
  },
  {
    version: "1.365.0",
    date: "2026-08-25",
    changes: [
      "The calorie ring on Nutrition is now split by macro \u2014 the arc still shows how far through your goal you are, but coloured by where those calories came from, with each share written under its name.",
      "Your meals are one continuous list instead of six separate cards with gaps between them, so less of the screen is spent on nothing.",
    ],
  },
  {
    version: "1.364.0",
    date: "2026-08-25",
    changes: [
      "Building a meal is quieter. Each ingredient is now a single tidy row \u2014 name, how much, calories \u2014 and tapping one opens a dedicated screen to change the amount, with 1/2/3 serving and 100 g shortcuts. The meal\u2019s own name is the title now, with \u201cMakes 2 portions \u00b7 278 kcal each\u201d under it.",
      "Segmented buttons across the app (the srv/g toggle, the Health and More tabs) are a little taller, so they are easier to hit.",
    ],
  },
  {
    version: "1.363.6",
    date: "2026-08-24",
    changes: [
      "Fixed a water-logging path that would have overwritten the day's running total instead of adding to it, and would have thrown an error rather than saving. Nothing you can currently tap reached it \u2014 the water tile already used the correct sheet.",
    ],
  },
  {
    version: "1.363.5",
    date: "2026-08-24",
    changes: [
      "If you have reduce-motion turned on, the bouncing \u201cStart Set\u201d button now holds still instead of animating. It stays exactly where it is and is still the main button \u2014 it just stops moving.",
    ],
  },
  {
    version: "1.363.4",
    date: "2026-08-24",
    changes: [
      "The database footprint readout and its disk-reclaim controls now work from a desktop browser instead of only inside the phone app. They never needed the ring \u2014 they were just rendered behind the check for it, which meant disk could not be reclaimed at all while the app was broken or being rebuilt.",
    ],
  },
  {
    version: "1.363.3",
    date: "2026-08-24",
    changes: [
      "The raw-frame packer, which compacts old ring data to reclaim database space, now has a button in the BLE console instead of being command-line only. It shows how much is left to pack, and any bucket it refuses to compact is listed with the reason rather than counted as nothing done.",
    ],
  },
  {
    version: "1.363.2",
    date: "2026-08-24",
    changes: [
      "There is now a button for telling the app the ring was re-keyed, instead of it being a command-line-only step. It says plainly that nothing happens until the ring next syncs, shows a declaration that is waiting, and lets you cancel one made by mistake.",
    ],
  },
  {
    version: "1.363.1",
    date: "2026-08-24",
    changes: [
      "The BLE console's Redecode and the historical step backfill now wait for the work to actually finish and report what happened. Before, a long run reported \u201cfailed\u201d for work that had completed, and the backfill said \u201cDone\u201d the moment the request timed out \u2014 so a retry could kick off another full re-run of the heaviest job in the app.",
    ],
  },
  {
    version: "1.363.0",
    date: "2026-08-24",
    changes: [
      "Every screen now works out what day it is from your own timezone rather than the phone's or the app's default. This finishes a sweep across the whole app \u2014 health, nutrition, running, activity, stats and the workout screens \u2014 so logs, streaks and \u201ctoday\u201d markers all agree with each other when you're not in Brisbane.",
    ],
  },
  {
    version: "1.362.0",
    date: "2026-08-24",
    changes: [
      "The workout picker and the workout screens now work out what day it is from your own timezone rather than the app's default, so the recommended session, the morning check-in prompt and the day-review banner all land on the right day when you're not in Brisbane.",
    ],
  },
  {
    version: "1.361.0",
    date: "2026-08-24",
    changes: [
      "The morning check-in, mood check-in, water log and body-metric log now file what you save under your own day rather than the phone's or the app's default \u2014 they disagree whenever your timezone isn't Brisbane, and the body-metric sheet was using two different answers for the same save.",
    ],
  },
  {
    version: "1.360.0",
    date: "2026-08-24",
    changes: [
      "The Training Calendar's today marker now uses your own timezone setting instead of the device's — if you'd set a timezone other than Brisbane, it could highlight the wrong day.",
    ],
  },
  {
    version: "1.359.0",
    date: "2026-08-24",
    changes: [
      "The Devices screen now says so when the ring has no key stored, instead of still showing it as synced from old data — this is when the ring actually can't sync at all, and the app was the last place that would tell you.",
    ],
  },
  {
    version: "1.358.0",
    date: "2026-08-24",
    changes: [
      "Two collapse/expand buttons (the weights summary panel, the added-weight picker) now announce their open/closed state properly to screen readers.",
    ],
  },
  {
    version: "1.357.0",
    date: "2026-08-24",
    changes: [
      "The end-of-workout “How hard was that session?” rating is gone — the app now works out how hard a session was from your own set ratings instead of asking you to judge the whole thing as one number.",
    ],
  },
  {
    version: "1.356.0",
    date: "2026-08-24",
    changes: [
      "Two Health cards (HR Recovery Profile, Estimated 1RM) now say so when they can't load, instead of silently vanishing as if you had no data yet — including when you'd simply hit the app's own rate limit.",
    ],
  },
  {
    version: "1.355.0",
    date: "2026-08-24",
    changes: [
      "A set with no recorded target reps can no longer nudge a prescription upward on RPE alone \u2014 it needed the same missing-data caution the app already applied when deciding whether to cut a prescription down.",
    ],
  },
  {
    version: "1.354.0",
    date: "2026-08-24",
    changes: [
      "Estimated 1RM and prescribed weights are now a little more conservative on sets logged past about 6 reps with no set target \u2014 those were feeding the estimate at full strength instead of the same discount an AMRAP set already gets elsewhere, which meant a high-rep set without a specific target could push a prescription higher than it should.",
    ],
  },
  {
    version: "1.353.0",
    date: "2026-08-24",
    changes: [
      "Pace now shows up on activities that have distance and duration but where nothing calculated it \u2014 32 of the last 39 logged walks and runs were missing it, which meant most of the efficiency chart was empty.",
    ],
  },
  {
    version: "1.352.0",
    date: "2026-08-24",
    changes: [
      "Deleting an activity log that's already gone (a double-tap, or one already removed on another device) now behaves the same as before; deleting one that never belonged to you, or never existed, is now reported honestly instead of as a silent success.",
    ],
  },
  {
    version: "1.351.0",
    date: "2026-08-24",
    changes: [
      "The admin ring debug page's Device Metrics sparklines now draw a night-only signal as a short line with visible gaps around it, instead of stretching a few hours of samples to fill the whole width like they ran all day.",
    ],
  },
  {
    version: "1.350.0",
    date: "2026-08-24",
    changes: [
      "Deleting a logged activity now works with no connection. It was the one activity write that went straight to the server with nothing queued behind it, so offline it just failed \u2014 everything else about an activity, including creating it, already went through the offline queue.",
    ],
  },
  {
    version: "1.349.0",
    date: "2026-08-24",
    changes: [
      "The saved-meals list, the meal-plan cards and the ring debug log stop redrawing themselves when nothing about them changed. Each was wrapped in a re-render guard that a detail at the call site was quietly cancelling out, so the whole saved-meals list redrew on every keystroke elsewhere on the screen.",
    ],
  },
  {
    version: "1.348.0",
    date: "2026-08-24",
    changes: [
      "Typing an impossible number into a health log now says so straight away. A 5,000 kg weight used to be accepted, saved, and then quietly discarded on the way to the server \u2014 the number you typed simply never appeared again. Weight, body fat, steps, calories, the three macros and a custom water amount are all checked as you type now, against the same limits the server uses, with a message naming what the value has to be between.",
    ],
  },
  {
    version: "1.347.0",
    date: "2026-08-24",
    changes: [
      "Two things you could do a fortnight ago work again. On a day's detail screen, tapping a logged exercise opens its history \u2014 the weight trend, the estimated one-rep max, every past session of it \u2014 and tapping a logged activity opens its full detail with the heart-rate chart and route. Both used to live on a panel that became unreachable when the calendar started opening the day screen instead.",
    ],
  },
  {
    version: "1.346.0",
    date: "2026-08-24",
    changes: [
      "A workout set that fails to save now says so. Logging a set writes it to the phone, sends it to the server, and falls back to the offline queue if that send fails \u2014 but if the phone's own database was also unavailable, that last step failed with no message at all, while the buzz and the counter had already said it saved. It now warns in the log and tells you the set did not save, so it can be re-entered rather than silently lost.",
    ],
  },
  {
    version: "1.345.0",
    date: "2026-08-24",
    changes: [
      "Fixed a class of stale numbers after a save. Sixteen places \u2014 logging water, ticking a supplement, saving an activity or a walk or a fitness test, editing a food entry, saving or deleting a meal, logging an injury, rating a session \u2014 refreshed the app's cached figures a moment too early, before the save had reached the server, so the old numbers were fetched back and kept until they aged out on their own. Deleting a food entry had the opposite fault: offline it refreshed nothing at all.",
    ],
  },
  {
    version: "1.344.0",
    date: "2026-08-24",
    changes: [
      "\"Finished logging\" now sits directly under the meals instead of at the very bottom of the Nutrition screen, and End of Day moved to the end. The button had never been pressed since it shipped, and the maintenance estimate it feeds ignores any day that is not marked \u2014 so a control nobody reached was withholding the whole feature rather than just degrading it.",
    ],
  },
  {
    version: "1.343.0",
    date: "2026-08-24",
    changes: [
      "A deload session now says so. The Intensity control read \"Full \u00b7 As prescribed\" while the card directly under it said \"Deload session \u00b7 Auto-applied\", and the workout header showed no deload marker at all \u2014 so a lighter session could be trained believing it was a full one. Both now follow what was actually prescribed for today, and \"As prescribed\" sits under whichever option the engine chose, with the other labelled as an override.",
    ],
  },
  {
    version: "1.342.0",
    date: "2026-08-24",
    changes: [
      "Paste a recipe link into \"meals you usually eat\" when building a plan and it becomes a meal, with the site it came from shown beside it. If the page says how many the recipe serves, the numbers are already for one serving. If it does not, you are asked \u2014 the figures until then are for the whole batch, and a loaf counted as one meal is a mistake that looks entirely normal on screen.",
    ],
  },
  {
    version: "1.341.0",
    date: "2026-08-24",
    changes: [
      "Saved meals can have a photo. Edit a meal and there is a tile beside the name: tap it for the camera or gallery, tap the corner to remove it. The picture is shrunk on the phone before it is saved \u2014 a normal camera photo is far too big to store against a meal, so it becomes a small thumbnail around 6 KB, and the tile shows you the size so you can see it stayed small.",
    ],
  },
  {
    version: "1.340.1",
    date: "2026-08-24",
    changes: [
      "Logging food updates Home straight away. The calorie figures were being refreshed a moment too early \u2014 before the log had reached the server \u2014 so the app fetched the old totals back and kept them. Home showed 208 kcal left while the Nutrition tab showed 166, a gap of exactly one unlogged item, and it stayed wrong until the cached figure aged out on its own.",
    ],
  },
  {
    version: "1.340.0",
    date: "2026-08-24",
    changes: [
      "Every meal in your plan now has a Save to My Meals button, plus Save all. A saved plan meal is an ordinary saved meal \u2014 it logs in one tap, prints a label with a QR, and can be edited ingredient by ingredient \u2014 so the plan is a thing you generate from rather than a thing you have to keep opening.",
      "Saving is remembered, so a meal already kept shows \"In My Meals\" instead of offering again, and Save all only counts what is left. Pressing it twice cannot produce duplicates. Meals kept this way carry a \"From plan\" tag in My Meals.",
      "Fixed: the whole meal-plan feature could not be written to at all. Creating a plan, renaming or activating or deleting one, changing meals per day, editing a single meal, and saving dietary restrictions all failed with \"Invalid body\" no matter what was sent. Five routes read the request and then validated a variable that was never filled in.",
    ],
  },
  {
    version: "1.339.0",
    date: "2026-08-24",
    changes: [
      "A free walk or run now shows your heart rate while you are walking. The strap was already streaming beats \u2014 the same one feeding the cadence reading on that screen \u2014 and the number was already being saved afterwards; it just was not shown at the one time you could act on it. It goes grey and says \"(stale)\" if the strap stops reporting, rather than freezing on the last reading.",
      "The same screen now shows a running step total and, on a hilly route, how much you have climbed. The step count is estimated from cadence and needs the strap, so it stays hidden rather than showing zero when there is nothing to count. The guided walk shows the step total too, so the two screens agree.",
    ],
  },
  {
    version: "1.338.0",
    date: "2026-08-23",
    changes: [
      "Foods in the History list and in food-database search results now line up. Calories sit in their own column on the right instead of being buried in the grey line under the name in one place and stacked over a serving size in another \u2014 a list of foods was three different shapes depending on where you were looking at it.",
    ],
  },
  {
    version: "1.337.0",
    date: "2026-08-23",
    changes: [
      "There is now an \"I've finished logging\" button at the end of the Nutrition day, with an Undo. Only days you mark are used to work out what you actually burn \u2014 previously a day you stopped logging halfway through looked exactly like a completed light day and pulled the estimate down with nothing to stop it. Measured on the underlying change: fourteen days at a true 2,600 maintenance, six of them stopping at 1,400, came out 514 kcal low with nothing flagged.",
      "A counter under the button says how many days are marked and how many more the estimate needs. It ships with the button on purpose: the button feeds something that was otherwise invisible, and that invisibility is why this went unnoticed until it was asked about.",
    ],
  },
  {
    version: "1.336.0",
    date: "2026-08-23",
    changes: [
      "The calorie bar is now a progress bar you fill toward the end, instead of a dial with a marker in the middle. The track runs red through amber to green just before the goal notch, with a short amber-and-red tail past it, and the fill is that same colouring clipped to what you have eaten \u2014 so the leading edge tells you where you stand without a second colour that could disagree with the words beside it.",
      "Home's nutrition ring answers \"how much is left\" rather than \"what were my macros\". It used to be a full circle split into protein, carbs and fat \u2014 which the three rows next to it already say in grams \u2014 so it never showed progress at all. It now sweeps with what you have eaten, greys the remainder, and the centre counts down and flips to \"over\" once you pass the budget.",
    ],
  },
  {
    version: "1.335.0",
    date: "2026-08-23",
    changes: [
      "Home and Nutrition now show the same calorie budget. Three different numbers were on screen at once from the same data \u2014 the bar said 2,180, Home's card 2,451 and the Nutrition ring 2,001 \u2014 so one card could say \"Goal reached\" while the card above it said you had 166 kcal left. Both cards now count against the figure the bar describes underneath them: your resting burn, plus your target, plus what you actually earned from movement.",
      "The Nutrition ring's protein, carb and fat bars now grow with the day too. They were measured against your rest-day numbers, so a day with 550 kcal earned reported fat over target when it was well under. Protein deliberately does not move \u2014 it is set per kilo of bodyweight, and a walk does not create protein demand \u2014 so the earned calories go to carbs and fat in the ratio they already hold.",
      "The ring's \"+N from cardio\" line now reads \"from movement\", because that number always included strength sessions and steps. On a leg day it was crediting a whole session to cardio.",
    ],
  },
  {
    version: "1.334.0",
    date: "2026-08-23",
    changes: [
      "You can edit and delete logged training again. Open a day from the calendar and every exercise now has an edit and a delete control, every workout card has a delete, and every activity has a delete \u2014 with the same confirmations as before. These went missing on 8 August when the day tap moved from a pop-up sheet to the full day screen and the controls stayed behind on the sheet, which nothing opens any more; for a fortnight a mistyped weight or a stray session could be logged but never corrected. Editing a set writes the new weight and reps straight through, and deleting the last exercise in a workout removes the empty workout with it.",
    ],
  },
  {
    version: "1.333.5",
    date: "2026-08-23",
    changes: [
      "Deleting a meal type that has entries against it now asks where they should go instead of just refusing. Pick another meal type and everything moves across, then the old one is removed \u2014 previously the button could only fail, and the only way through was deleting every entry by hand. It says up front that past days move too: a 3 pm snack moved to Lunch reads as Lunch on every earlier day, which is the point, but it should not be a surprise.",
    ],
  },
  {
    version: "1.333.4",
    date: "2026-08-23",
    changes: [
      "Photos for the food scan are now shrunk on your phone before they are sent. A full-resolution capture was going up whole \u2014 measured at 4000\u00d73000, that is about 2.2 MB of upload; it is now about 300 KB, an 87% cut. Nothing is lost: the model normalises every image to the same size before it reads it, so the extra pixels were never looked at. This should shorten the wait between taking the photo and seeing the result, though it does not rule out other causes.",
    ],
  },
  {
    version: "1.333.3",
    date: "2026-08-23",
    changes: [
      "A workout's calorie estimate now says what it was worked out from. With a heart-rate reading it reads EST. HR KCAL and responds to how hard the session actually was; without one it reads EST. MET KCAL and comes from the clock and an assumed effort, so two sessions of the same length give the same number. About half your sessions have no strap reading, so a day often shows one of each \u2014 previously both were labelled the same and there was no way to tell which figure responded to effort. The finish screen says \u201cfrom heart rate\u201d instead of naming an effort level when the heart rate produced the number.",
    ],
  },
  {
    version: "1.333.2",
    date: "2026-08-23",
    changes: [
      "If you train the same session twice in one day \u2014 two Push days, say \u2014 the day screen and the week-day sheet now show each one's own start, finish and length. Both were showing the later workout's times against both entries, so a 32-minute morning session read as the 82-minute evening one, and the earlier one's times were not shown anywhere.",
    ],
  },
  {
    version: "1.333.1",
    date: "2026-08-20",
    changes: [
      "The calories shown when you finish a workout now come from your heart rate for that session, the same as everywhere else in the app. The finish screen was still estimating from the clock and your effort rating alone, so a workout you wore the strap for was reported one way there and another way on the day screen \u2014 two different figures for the same session. There is now one estimate behind both.",
    ],
  },
  {
    version: "1.333.0",
    date: "2026-08-20",
    changes: [
      "Each workout on the day screen now shows what it burned, beside its volume, exercises and sets — the same figure the day’s energy breakdown counts, so the two cannot disagree. It reads as ~639 EST. KCAL because it is an estimate from the session’s length and heart rate, not from the weight you moved; a session with nothing to estimate from shows no figure rather than a confident zero.",
    ],
  },
  {
    version: "1.332.2",
    date: "2026-08-20",
    changes: [
      "The calories shown when you finish a workout are now worked out from your most recent weigh-in. They were being worked out from the very first weight you ever logged, so the figure drifted further from the truth the more your weight moved \u2014 and it disagreed with the same workout's contribution to the day's energy budget. The two now match.",
    ],
  },
  {
    version: "1.332.1",
    date: "2026-08-19",
    changes: [
      "Meal labels are composed properly again. The text block used to be pinned to the top of the label while the code was pinned to the bottom, so a meal with one or two ingredients left a band of empty space above the code \u2014 up to 8.6 mm, about an eighth of the label. The leftover space is now shared, and the calorie figure sits on the label's centre line with KCAL beside it, rather than the number and unit being centred as a pair.",
    ],
  },
  {
    version: "1.332.0",
    date: "2026-08-19",
    changes: [
      "Saved meals can now carry a small photo, so a meal you built weeks ago is recognisable from more than its name. The storage and sync are in; the picker itself lands next, and until then nothing changes on screen.",
    ],
  },
  {
    version: "1.331.0",
    date: "2026-08-19",
    changes: [
      "Day detail now shows calories in against calories out across the day, so you can see when you refuelled against when you burned it. Meals appear as bars at the time you ate them; the burn line's shape comes from your heart rate. The day's totals are unchanged \u2014 only their timing is new, and the chart says so, because heart rate rises for reasons other than movement.",
    ],
  },
  {
    version: "1.330.0",
    date: "2026-08-19",
    changes: [
      "When the Coach swaps an exercise, it now sets the new exercise's role instead of silently keeping the old one's. The role decides the sets and percentages you get prescribed, so a light movement swapped in for a heavy one no longer inherits the heavy loading — and the Coach tells you what the role will be before you accept the change.",
    ],
  },
  {
    version: "1.329.0",
    date: "2026-08-19",
    changes: [
      "Your macro targets now grow with the day like your calorie budget does. Earn 500 calories from movement and the carbs and fat you are aiming for go up to match; protein stays where it is, because it is set from your bodyweight and a walk does not change how much you need.",
    ],
  },
  {
    version: "1.328.0",
    date: "2026-08-19",
    changes: [
      "You can now delete a meal type that has entries against it. Deleting one asks you to move its entries to another meal type, and does the move and the delete together — until now the refusal told you to reassign them first, which was something the app had never let you do, so the only way out was deleting the entries themselves.",
      "Moved entries are re-timed to their new meal's window, so a 3pm snack moved to Lunch does not sit outside Lunch on the day view.",
    ],
  },
  {
    version: "1.327.0",
    date: "2026-08-19",
    changes: [
      "A food log now records when you ate, not when you tapped. Log it inside the meal's own time window and it keeps the real time; log it outside — including when you back-fill yesterday the next morning — and it lands in the middle of that meal's window, on the day you filed it against.",
      "Existing logs whose time fell on a different day than the date they were filed under have been corrected the same way. Logs entered on the right day were left exactly as they were, because that time was real.",
      "Fixed a sync gap that would have kept those corrections on the server: a food log already on your phone could not learn a changed time or meal from a sync, only a changed quantity.",
    ],
  },
  {
    version: "1.326.0",
    date: "2026-08-19",
    changes: [
      "The meal label's Share button did nothing on the phone. It is now two buttons — Save to gallery, which writes the label straight into your Photos, and Share, which hands it to another app — and both of them tell you what happened either way.",
      "A saved label now prints at the 50 mm it was drawn at. It carried no size information before, so printers assumed their own default and it came out at about 312 mm.",
      "The label style you pick is remembered instead of resetting to the default every time you open the sheet.",
    ],
  },
  {
    version: "1.325.9",
    date: "2026-08-19",
    changes: [
      "Sleep data on Home, Health and the Sleep screen now refreshes after any change to it, not just after a ring sync. Editing a sleep record by hand used to leave those screens showing the old numbers until you navigated away and back.",
    ],
  },
  {
    version: "1.325.8",
    date: "2026-08-19",
    changes: [
      "Changing your display name or profile picture now updates the greeting and avatar on Home straight away, instead of waiting for the next app restart.",
    ],
  },
  {
    version: "1.325.7",
    date: "2026-08-19",
    changes: [
      "Four more places keep themselves up to date instead of holding what they loaded at app start: the training-stress line on Health, the heart-rate zone profile behind both activity detail sheets, and the muscle-recovery card on the workout picker.",
    ],
  },
  {
    version: "1.325.6",
    date: "2026-08-19",
    changes: [
      "Six more cards \u2014 the day timeline, the calendar, strength progress, HR recovery, cardio trends and the detected-exercise card \u2014 now update themselves when their data changes, instead of showing whatever they loaded when the app started. This is the same fix as the heart-rate card got, applied to the next batch; the remaining screens follow.",
    ],
  },
  {
    version: "1.325.5",
    date: "2026-08-19",
    changes: [
      "Meal labels are drawn as squares now, so the artwork uses the corners it was leaving empty for a round die \u2014 64% more room. Every style\u2019s scannable code is larger as a result, and the default style fits four lines of ingredients where it fitted three. The \u201csquare dies only\u201d warning is gone, since there is no longer a style that a round die treats differently. The Plaque style\u2019s double ring is now a square frame rather than two circles, which is what the rest of the label became. Codes are also drawn on a whole-pixel grid, so every module has the same crisp edge instead of a slightly grey one \u2014 they scan more reliably, on screen and on paper.",
    ],
  },
  {
    version: "1.325.4",
    date: "2026-08-19",
    changes: [
      "The heart-rate profile card on Health now updates when its data changes, instead of showing whatever it had when the app started. A project-wide check was added at the same time so no new screen can be built the old way \u2014 19 screens still are, and they will be converted one at a time.",
    ],
  },
  {
    version: "1.325.3",
    date: "2026-08-19",
    changes: [
      "Groundwork for the nutrition redesign \u2014 no visible change. Two of the screens it lands on had grown to the size limit the project enforces, so nothing could be added to them; the food-log loader and the \u201cadd a food by hand\u201d form now live in their own files. One small repair rode along: if adding a food by hand fails, the form keeps what you typed instead of clearing it.",
    ],
  },
  {
    version: "1.325.2",
    date: "2026-08-19",
    changes: [
      "Home\u2019s nutrition card now shows the same on-target bar as the Nutrition tab, instead of a progress fill against a target that never moves. Under both bars is a line saying where today\u2019s budget came from \u2014 the amount you get before moving, plus what you earned by moving \u2014 so a number that grows during the day reads as intended rather than as a glitch.",
      "The card explaining why your set goal and today\u2019s budget differ now appears while those two numbers actually differ. It was hidden until your maintenance had been measured from several days of logging \u2014 which is exactly the period when nothing else on the screen accounts for the gap. It still only offers to change your target once there is measured data behind the suggestion.",
    ],
  },
  {
    version: "1.325.1",
    date: "2026-08-19",
    changes: [
      "The energy balance bar on Home updates as you log, instead of only after restarting the app. Logging food or water cleared the stored figure correctly, but nothing told the card on Home to go and fetch a new one \u2014 and because Home never closes while you use the app, it kept showing the number it had when you opened it. Cards that read stored figures can now be told when one changes.",
    ],
  },
  {
    version: "1.325.0",
    date: "2026-08-19",
    changes: [
      "Meal labels print the ingredient list again. The centred style \u2014 the default \u2014 had no room left for it once the name, calories and macros were drawn, so it printed none at all, at any meal name length, and the preview quietly stopped mentioning ingredients rather than saying so. The headline figures are slightly smaller now and three wrapped lines of ingredients fit beneath them; the code is still larger than the style this replaced. If a label ever has no room for the list again, the preview says so in red instead of going silent.",
      "Labels are drawn at twice the resolution, so the printed artwork is 600 dpi rather than 300. The scannable code was being drawn with soft, half-pixel edges, which is exactly what ink spread then merges \u2014 this affects every label style, not just the default.",
      "The style picker no longer promises \u201cthe full ingredient list\u201d, since long lists are summarised; and it had gone on calling Black band \u201cthe default\u201d after it stopped being one.",
    ],
  },
  {
    version: "1.324.9",
    date: "2026-08-18",
    changes: [
      "Typing in the meal plan editor no longer redraws every meal's macro bars on each keystroke. The bars were built to skip redrawing when nothing about them had changed, and that had never actually worked \u2014 so renaming a meal or writing an instruction re-rendered the whole list letter by letter.",
    ],
  },
  {
    version: "1.324.8",
    date: "2026-08-18",
    changes: [
      "Today's steps, water, active energy and the \u201ctrained today\u201d markers now use your own timezone instead of Brisbane's. If you are far enough from Brisbane that your calendar date differs from its \u2014 fourteen hours a day in New York \u2014 the app treated today's data as if it were yesterday's and hid it: the Health screen's today values stayed blank, the workout screen showed sets you had already logged as not yet done, and the \u201cTrained today\u201d badge never appeared. Nothing changes for a Brisbane user.",
    ],
  },
  {
    version: "1.324.7",
    date: "2026-08-18",
    changes: [
      "Losing the database connection no longer throws away everything waiting to sync. If the server was unreachable for around 45 minutes \u2014 an ordinary outage \u2014 every pending change on the phone was marked failed and had to be retried one at a time by hand, even though nothing was wrong with any of them. The app now recognises the difference between the server being down and a change being genuinely rejected: it waits and retries on its own, and only real rejections show up as failures.",
    ],
  },
  {
    version: "1.324.6",
    date: "2026-08-18",
    changes: [
      "The nutrition screens now follow your chosen accent colour. Selected chips, checkboxes, the meal plan card and the delete warnings were all painted a fixed green or red, so changing your accent left them behind \u2014 and in light mode they stayed at a shade the rest of the app deliberately darkens for readability.",
    ],
  },
  {
    version: "1.324.5",
    date: "2026-08-18",
    changes: [
      "Editing or deleting something that does not exist \u2014 or is not yours \u2014 now says so, instead of reporting a server error. Six write actions answered with a generic failure and, in four cases, an empty response the app could not even read, which also meant the phone treated a permanent refusal as a temporary glitch and kept retrying it.",
    ],
  },
  {
    version: "1.324.4",
    date: "2026-08-18",
    changes: [
      "Finishing one workout no longer counts as several. If the Finish button was tapped rapidly, or an offline completion was re-sent, the programme\u2019s progress counter could jump by two or three off a single session \u2014 which pushed you into the next training phase, and into a deload, earlier than you had actually earned. The workout record itself was always correct; only the counter was wrong. It now advances exactly once no matter how many times the completion arrives.",
    ],
  },
  {
    version: "1.324.3",
    date: "2026-08-18",
    changes: [
      "The one-line explanation on a prescribed run now stays the same wording each time you open the screen. It was being re-written by the AI on every visit \u2014 the same run described about seven different ways \u2014 because the card asked for a fresh sentence every time it mounted.",
    ],
  },
  {
    version: "1.324.2",
    date: "2026-08-18",
    changes: [
      "Logging a body measurement with a wrong or misspelt field name is now rejected instead of quietly landing on today's date with a success message. Sending a date under the wrong name used to write the value onto today and report success \u2014 measured three ways. Nothing you do in the app sends the wrong names, with one exception now caught: logging water from the metric tile on the web fallback was being discarded entirely, and it now fails visibly rather than silently.",
    ],
  },
  {
    version: "1.324.1",
    date: "2026-08-18",
    changes: [
      "Fixed the session-RPE rating silently not saving in one case. Rating a workout that the server did not have a record of reported success and saved nothing \u2014 and on the phone the pending change was then thrown away, so the rating stayed on the device and never reached the server, with nothing left to retry. It is now reported as a failure and retried, so it either lands or shows up as failed instead of quietly disappearing.",
    ],
  },
  {
    version: "1.324.0",
    date: "2026-08-18",
    changes: [
      "The meal label now has the layout you asked for, and it is the new default: name, calories, macros, the ingredients, then the code \u2014 all centred. The ingredients run across the line and wrap, rather than taking a line each.",
      "That change is what lets a ROUND label carry the whole ingredient list. Running the ingredients across spends width instead of height, and the height it gives back goes to the code \u2014 so the new default prints a code about 40% larger than the old one AND lists the ingredients, on either a round or a square die.",
      "The stacked square layout stays as an option for anyone who prefers it. Every style is still there to cycle through.",
    ],
  },
  {
    version: "1.323.0",
    date: "2026-08-18",
    changes: [
      "Meal labels can now print the ingredient breakdown \u2014 \u201c200g Beef mince\u201d, one line each, for a single serving. It is a new \u201cSquare \u00b7 ingredients\u201d style, and it is marked SQUARE because it uses the corners a round die cuts off: there is no room for a list on a round label without shrinking the code, and the code is the part that has to keep working. It also has the largest, most scannable code of any style.",
      "The label preview now says how many ingredients will actually print, and tells you when some were summarised as \u201cscan for the full list\u201d rather than quietly dropping them.",
      "Corrected the code size the preview reports. It was dividing by the wrong number and reading about a quarter larger than what is really printed \u2014 worth knowing before a test print, since fine modules are what ink spread destroys.",
    ],
  },
  {
    version: "1.322.2",
    date: "2026-08-18",
    changes: [
      "On Health → Training Load, a deload or testing day is now marked inline next to the day name \u2014 \u201cMon (D)\u201d \u2014 instead of on a line of its own. The flag used to add a whole extra row to that day, which pushed its bar about 12 pixels higher than the others and made it collide with the heading above: two days with the same volume drew at visibly different heights on a chart whose whole job is comparing them.",
    ],
  },
  {
    version: "1.322.1",
    date: "2026-08-18",
    changes: [
      "Groundwork for the Redecode button reporting honestly. Redecode takes longer than the server is allowed to hold a request open, so it came back as \"failed\" for work that had actually finished \u2014 and a failure that isn't real invites pressing it again, which is the single heaviest thing the app can be asked to do. It can now be started and then checked on separately. The button itself still uses the old path until its side of the change lands, so what you see is unchanged for now.",
    ],
  },
  {
    version: "1.322.0",
    date: "2026-08-18",
    changes: [
      "Re-pairing the ring no longer shifts the timestamps on your whole sleep history. When the ring re-sends buffered history after a re-pair, the app used to read that as the ring's clock having been reset and re-dated everything against it \u2014 which is what moved months of nights by twelve to fourteen hours, twice. A replay of history the ring already sent is now recognised as exactly that.",
      "A genuine ring re-key is something you now tell the app about, rather than something it tries to work out from the data. It still notices one you forgot to mention, if the ring's counter really did restart.",
    ],
  },
  {
    version: "1.321.2",
    date: "2026-08-18",
    changes: [
      "Fixed the AI health insights inventing behaviour out of missing readings. A metric with no reading was being handed to the model as the words \u201cno data\u201d, which it read as a measurement of zero \u2014 so an account with no step data was told its tracker \u201cshows zero movement\u201d and that \u201cthis inactivity creates a significant gap\u201d. Unmeasured metrics are now left out entirely and named separately as not recorded, so an insight can say a reading is missing but can no longer treat it as something you did or did not do. A real zero is still a real zero.",
    ],
  },
  {
    version: "1.321.1",
    date: "2026-08-18",
    changes: [
      "The times on your ring's raw events are now worked out fresh from the ring's clock every time they are read, instead of being written onto each event once and left there. The stored copy went stale twice this year when the clock maths was corrected, and rewriting a million of them is what filled the disk last week \u2014 that rewrite no longer happens at all, and Redecode no longer performs it.",
      "Freed 136 MB by removing an index that only existed to support the old stored timestamps.",
      "Fixed: the Health tab's Ring section decided whether your ring was connected by asking whether it could name a last-reading time. Those are different questions, and the section would have vanished silently for a ring that had reported but whose clock could not be pinned down. It now asks whether the ring has reported at all.",
    ],
  },
  {
    version: "1.321.0",
    date: "2026-08-18",
    changes: [
      "Readiness now scores the Recovery Index against a 5-hour target instead of 6. That number used to come from Oura\u2019s public wording; it has now been fitted against Oura\u2019s own version of the same measurement, using the 15 nights before your ring was re-keyed where both exist side by side. Ours tracks theirs closely but was reading about 10 points low every night. Expect readiness to read roughly half a point to one and a half points higher \u2014 no day goes down, and nothing about deload or rest-day advice changes on any day measured.",
      "Readiness scores now record which version of the model produced them, so a future scoring change can be told apart from a change in your actual data. Sleep scores from before yesterday do not have this, which is why the sleep trend has a step in it.",
    ],
  },
  {
    version: "1.320.0",
    date: "2026-08-18",
    changes: [
      "Saved meals can now print a food label. Open a saved meal and tap the code icon to get a 50 \u00d7 50 mm label with the meal name, its calories and macros, a blank line to write the date on, and a scannable code \u2014 in four styles you can switch between. Scanning that code with the food scanner logs the meal straight away.",
      "The figures on the label are for one serving, and so is what scanning it logs. On a batch recipe that makes two, the label shows what one portion is rather than the whole tub.",
    ],
  },
  {
    version: "1.319.1",
    date: "2026-08-18",
    changes: [
      "Everything that reads your ring's raw history now looks in both places it can live \u2014 the new compact store as well as the original one. Nothing has moved yet, so you will not see a difference; this is what makes the move safe when it happens. The BLE admin screen also counts the compact store and names each event type from its tag, so an event whose stored label had gone stale now reads correctly.",
    ],
  },
  {
    version: "1.319.0",
    date: "2026-08-18",
    changes: [
      "Sleep Score has been recalibrated so it actually uses its range. It was averaging 87 with half of all nights landing between 86 and 92 — a genuinely bad night and a great one both read “high”, which made the number close to useless for telling them apart. Over the same nights it now averages 70 and spans 32 to 99, with your best nights near the top and your worst in the 30s. Nothing about your sleep changed, only how it is scored, so expect most nights to read lower than you are used to — a night in the 70s is now a good night.",
      "Two specific things that were wrong: scoring exactly your own HRV and heart-rate baseline used to award 90 and 86 out of 100, so being merely normal read as near-perfect; and the REM target sat at 1.8 h when your own median is 1.86 h, so almost every night maxed that contributor out. Both now put your own norm in the middle of the range where it belongs.",
      "The “your sleep score was low” rest-day hint now triggers at 42 rather than 60, so it still fires about as often as it did before rather than three times as often on the new scale.",
      "Sleep scores from before this change are not recalculated, so the sleep trend chart will show a step where the two models meet — older days will look higher than they would today.",
    ],
  },
  {
    version: "1.318.11",
    date: "2026-08-17",
    changes: [
      "Internal groundwork for shrinking the ring-data store, which is the bulk of the database and what filled the disk in August. Nothing is stored differently yet \u2014 this adds the new compact format and the table that will hold it, both proven to return the original bytes exactly. Your raw ring history is untouched.",
    ],
  },
  {
    version: "1.318.10",
    date: "2026-08-17",
    changes: [
      "The “Accent ring” home screen style now spells out High, Moderate or Low next to its coloured dot. Before, that dot was the only thing saying which band a score fell into — unreadable if you have trouble telling those colours apart. Every other style is unchanged.",
    ],
  },
  {
    version: "1.318.9",
    date: "2026-08-17",
    changes: [
      "The goal and profile pickers no longer grey themselves out for the moment it takes to save a change. That was interrupting keyboard use \u2014 the browser drops focus from a control that becomes disabled, so each arrow keypress moved the selection and then jumped you out of the group. The protection against double-saving is unchanged.",
    ],
  },
  {
    version: "1.318.8",
    date: "2026-08-17",
    changes: [
      "Fixed: a very short activity is saved instead of being thrown away. Anything under three seconds rounded to a duration of zero, which the server refused \u2014 so the recording vanished and you were told \u201cFailed to save activity\u201d, which was not what had happened. It now saves, and the same fix covers activities recorded offline, which were being dropped the same way.",
    ],
  },
  {
    version: "1.318.7",
    date: "2026-08-17",
    changes: [
      "Accessibility: the option groups across the app \u2014 intensity and session length on Workout, the goal and profile pickers, the home score-card style \u2014 now respond to the arrow keys and act as a single stop when tabbing, instead of making you tab through every option one at a time. Nothing changes for touch.",
    ],
  },
  {
    version: "1.318.6",
    date: "2026-08-17",
    changes: [
      "The AI Insight card no longer appears on a health screen that has nothing recorded yet. It was being asked to comment on empty data and would state your steps were zero rather than unrecorded \u2014 a brand-new account was told its inactivity created a significant gap on its first ever visit. Screens that do have data are unchanged.",
    ],
  },
  {
    version: "1.318.5",
    date: "2026-08-17",
    changes: [
      "Internal: a repeating server fault no longer fills the error log with thousands of near-identical copies of itself. One fault in August wrote 5,771 entries and 49 MB \u2014 the de-duplication was there, but each copy looked different to it because the database driver includes the whole query text, which changes with the size of the batch that failed.",
    ],
  },
  {
    version: "1.318.4",
    date: "2026-08-17",
    changes: [
      "Admin: when a re-decode fails it now says why. It was reporting which database query failed and never the reason, so a timeout, a dropped connection and a permissions problem all looked identical \u2014 which is why the sleep-time re-decode failed three times without anyone being able to tell what was wrong.",
    ],
  },
  {
    version: "1.318.3",
    date: "2026-08-17",
    changes: [
      "The Workout tab now tells a new account what to do instead of showing an empty card with a Start Workout button that did nothing. Before you have a program it says so and offers to create one; cardio and one-off activities were always available and still are.",
    ],
  },
  {
    version: "1.318.2",
    date: "2026-08-17",
    changes: [
      "The sleep-time fix in 1.318.0 did not actually apply \u2014 the database change behind it was too large to finish inside the time limit it runs under, so it was undone every time the app started, and re-decoding your history faithfully rebuilt the same wrong times. Split into two smaller steps, the important one first. **Run the re-decode again once this is live** \u2014 the previous run could not have worked.",
    ],
  },
  {
    version: "1.318.1",
    date: "2026-08-17",
    changes: [
      "Fixed: an activity started from the Coach's \"Log an activity\" link, from the end of a guided walk, or by opening the activity screen directly is no longer thrown away when you save it. Those routes left the screen with no activity type — it still timed the activity and still offered Save, but Save quietly did nothing and the activity was gone. The screen now asks what you are doing first, and Save says so if anything is still missing.",
    ],
  },
  {
    version: "1.318.0",
    date: "2026-08-17",
    changes: [
      "Groundwork for fixing the sleep times on Health, which have been showing midday bedtimes since the app was reinstalled. Re-pairing the ring made it replay several days of stored history, and the app mistook that replay for the ring\u2019s clock having been reset \u2014 which shifted every night in your history by about 14 hours. Nothing was lost: the readings are all still there and the durations, heart rate and HRV were never affected. This release corrects the clock records themselves; the stored nights are rewritten by a follow-up re-decode.",
    ],
  },
  {
    version: "1.317.6",
    date: "2026-08-17",
    changes: [
      "Fixed: a panel that streams new content no longer drags the whole page down with it. The ring's debug log did this on every line during a scan — the screen kept sliding away while you were aiming at a button, on the one screen where a mistimed tap can clear the ring key. The AI chat in the program builder had the same fault and is fixed with it.",
    ],
  },
  {
    version: "1.317.5",
    date: "2026-08-17",
    changes: [
      "Fixed: a deload the coach decides on its own now actually lightens the session. It was labelled \"Deload\" on the workout header while prescribing full weights, which is why one kept getting recommended \u2014 nothing about the training had changed, so the fatigue that triggered it never cleared. Sets now drop to the lighter deload prescription, and the session no longer flashes a \"New Personal Record!\" on submaximal work. Your recorded personal bests were never affected: the server has always refused to store a PR from a deload, so the badge was showing a record that was not being kept.",
    ],
  },
  {
    version: "1.317.4",
    date: "2026-08-17",
    changes: [
      "Accessibility: the option groups on More — Fitness Goal, Biological Sex, Activity Level, Weight Units and Food Region — now announce what they are and which option is selected. A screen reader previously read the buttons as a loose run with no indication of what they were choosing between. The Auto-detect button on the Timezone row now says what it detects.",
    ],
  },
  {
    version: "1.317.3",
    date: "2026-08-16",
    changes: [
      "Accessibility: the goal and body-measurement fields on More (steps, sleep, water, calories, weight, body fat) now announce their names to screen readers. They were showing a visible label that was not attached to the field underneath it.",
    ],
  },
  {
    version: "1.317.2",
    date: "2026-08-16",
    changes: [
      "Fixed: changing a goal on More now shows up on Health straight away. The water goal was fetched only by the Progress tab, so the value shown on the Body tab was never refreshed — your new goal was saved correctly the whole time, it just wasn't on screen.",
    ],
  },
  {
    version: "1.317.1",
    date: "2026-08-15",
    changes: [
      "Fixed: logging Exercise Readiness on Home now swaps the prompt for your tuned recommendation the moment you tap save, instead of leaving \"How are you feeling?\" on screen underneath the \"Readiness saved\" toast. The card was waiting on a local database write that can queue for minutes behind a sync.",
    ],
  },
  {
    version: "1.317.0",
    date: "2026-08-15",
    changes: [
      "Fixed: swiping to a previous day on Nutrition and back to a fresh today no longer leaves the previous day's meals showing on today. The screen keeps what is on it when a refresh comes back empty — so a hiccup can't wipe food you just logged — but it now knows which day that food belongs to, instead of holding onto it across a date change until the app was restarted.",
      "The weekly Training Load bar now draws a deload day as the training it was, striped rather than solid, instead of showing it as the same flat grey mark a rest day gets. Deload volume still stays out of the week's total lifted, so the headline number is unchanged. A testing day is now marked T rather than D.",
      "The day screen now has an Energy section: eaten, burned, and the net for the day, broken down into what came from workouts, activities, steps and resting burn. It reads the same numbers as Nutrition's Energy Balance card rather than computing its own. It stays out of the way on a day with nothing logged.",
      "Activity rows on the day screen show distance, calories, pace, average and max heart rate, steps and elevation — all of which the screen already had and was not displaying — instead of just a title and a duration.",
    ],
  },
  {
    version: "1.316.0",
    date: "2026-08-15",
    changes: [
      "Nutrition now has a Log Food button in its action row, alongside Water and Saved Meals. It opens the logger already set to the meal you are most likely eating, worked out from the time of day against your own Breakfast/Lunch/Dinner hours — the same way saving a meal and logging a planned meal already decide.",
    ],
  },
  {
    version: "1.315.0",
    date: "2026-08-15",
    changes: [
      "Planned meals can now be answered both ways. Alongside \"I ate this\" there is a dismiss button for a meal you skipped, so the plan stops asking about it for the rest of the day — and one tap undoes it if you hit it by mistake. Declining a meal never adds anything to your food or macros for the day.",
    ],
  },
  {
    version: "1.314.0",
    date: "2026-08-15",
    changes: [
      "Water and Saved Meals now sit directly under the macro ring on Nutrition, above your meals. Saved Meals used to be below every meal card, so how far you scrolled to reach it depended on how many meals your day had.",
    ],
  },
  {
    version: "1.313.0",
    date: "2026-08-15",
    changes: [
      "The developer tools — ring BLE debug, cadence calibration, device data capture, the error log, AI usage and the day-review audit — have moved out of the Admin Console to Settings → Developer. They were buttons inside a tab inside a console reachable only from the bottom of the More scroll, despite being the tools used most often. Admin now holds user administration only: users, invites, exercises, activities and feedback.",
    ],
  },
  {
    version: "1.312.0",
    date: "2026-08-15",
    changes: [
      "The Program Builder is its own screen at /program, opened from a control in the Workout tab's header or from More → Program. It used to live inside More under a sub-tab also called \"Workout\", two screens away from the Workout tab itself.",
      "The \"New program\" button on a post-deload AI prescription now actually opens the new-program sheet. It opened the Program Builder and stopped there, because the redirect in between dropped the part of the link that said which sheet to open.",
    ],
  },
  {
    version: "1.311.0",
    date: "2026-08-15",
    changes: [
      "Preferences, Theme & Appearance and Home Widgets have moved onto their own Settings screen, reached from a row in More. More is now a short list of rows instead of one long scroll holding your profile, achievements, goals, devices, every setting and the changelog.",
    ],
  },
  {
    version: "1.310.0",
    date: "2026-08-15",
    changes: [
      "\"Sync now\", \"Restore from cloud\" and \"Export my data\" have moved off the About list onto their own Data & Sync screen. They used to sit directly under the version number, which is not where anyone looks for a restore.",
    ],
  },
  {
    version: "1.309.0",
    date: "2026-08-15",
    changes: [
      "Your ring, chest strap and scale now live on a single Devices screen, reached from a row in More. They used to be four separate cards stacked two-thirds of the way down the More scroll, so \"is my ring connected?\" meant scrolling past your achievements and goals to find out.",
    ],
  },
  {
    version: "1.308.0",
    date: "2026-08-15",
    changes: [
      "The \"Why this recommendation?\" panel now tells you when body temperature isn't being used yet, and how far along its baseline is — for example \"still learning your baseline (18 of 30 nights)\". Before this it simply said nothing about temperature until a full month of sleep had been recorded, which was indistinguishable from the feature not existing.",
    ],
  },
  {
    version: "1.307.3",
    date: "2026-08-15",
    changes: [
      "The Heart Rate screen could fail to render on arrival when it had a cached profile to show. It read that cache while the page was still being built on the server, which produces two different first paints and can blank the screen.",
    ],
  },
  {
    version: "1.307.2",
    date: "2026-08-14",
    changes: [
      "Removed the Health tab's leftover card show/hide mechanism. The screen that set it was taken out in June 2026 but the reading half stayed, so any card hidden in that brief window stayed hidden with no way to bring it back — those cards are visible again.",
    ],
  },
  {
    version: "1.307.1",
    date: "2026-08-14",
    changes: [
      "Changing a goal now shows up on the Health tab straight away instead of after up to half an hour. The same delay applied to goals changed through Coach.",
      "Your goals are now kept on the server rather than only on the phone you set them on. Before this, opening the app on another device — or after a re-install — could show default goals while your real ones sat on the server, with no way for the two to agree.",
      "Clearing a goal now works. Emptying a goal field used to leave the old value stored, so it came back the next time the screen loaded.",
    ],
  },
  {
    version: "1.307.0",
    date: "2026-08-14",
    changes: [
      "Walks, runs and hikes now record a step count and calories burned instead of leaving both blank. Steps are worked out from the cadence your chest strap was already recording during the activity, and calories from its duration and your profile — both shown as estimates, because that is what they are.",
    ],
  },
  {
    version: "1.306.5",
    date: "2026-08-14",
    changes: [
      "Fixed four places where a save could be lost if the app's on-device database was not available: a finished guided walk, the end-of-day check-in, saving a meal, and deleting a food entry. They now fall back to saving on the server instead. The walk screen was the worst of them — it said the walk was saved and would sync later, when in fact nothing had been stored anywhere.",
    ],
  },
  {
    version: "1.306.4",
    date: "2026-08-14",
    changes: [
      "The Exercise Readiness check-in could open showing sore muscles left over from an earlier time you opened it, sometimes wide enough to warn about a whole-session deload — then show the right, shorter list if you closed and reopened. It now works out the suggestions fresh each time you open it.",
    ],
  },
  {
    version: "1.306.3",
    date: "2026-08-14",
    changes: [
      "Tell the AI Coach something hurts and it now asks about it — which exercise, what the pain is like, when it started — instead of immediately offering to log an injury. It was also filling in a severity you had never mentioned; it no longer guesses, and when it does not know, the confirmation screen tells you what will be recorded and where to change it.",
    ],
  },
  {
    version: "1.306.2",
    date: "2026-08-14",
    changes: [
      "Fixed the source of that 72.5 kg Incline Bench Press prescription. One log from the August 6th deload week kept a max-effort estimate it should never have had, and the app was allowed to read it as a genuine best lift. It now refuses to build a prescription off any deload set, whatever that set claims, and the bad row has been corrected.",
    ],
  },
  {
    version: "1.306.1",
    date: "2026-08-14",
    changes: [
      "AI workout plans now go stale after a week, as they were always meant to. If you hadn't run a particular session for more than seven days, it kept handing you the exact numbers it worked out last time — so a session planned during a deload week could still be prescribing deload percentages days after you'd recovered. It now regenerates instead.",
    ],
  },
  {
    version: "1.306.0",
    date: "2026-08-14",
    changes: [
      "The Oura Cloud connection is gone — the Connect / Sync Now / Disconnect buttons, the Health tab's Sync button, and the background syncs behind them. Your ring has been read directly over Bluetooth since July, so none of those could fetch anything; they just spent a request failing. All of your older Oura data is untouched.",
      "The ring card on More → Profile now shows what is actually true: battery and when the ring was last heard from, over Bluetooth. It used to show a battery percentage frozen since July, and a \"connected\" state that described a saved password rather than the ring.",
    ],
  },
  {
    version: "1.305.3",
    date: "2026-08-14",
    changes: [
      "The Warm Up countdown now scales with how long your session actually is. A 30-minute Quick session was still telling you to warm up for a flat 10 minutes, even though the app had already trimmed the exercise list to fit the shorter session — the two numbers came from different places. They now come from the same one, and the Android rest-timer notification agrees with the screen.",
    ],
  },
  {
    version: "1.305.2",
    date: "2026-08-13",
    changes: [
      "The \"Build or Modify Program\" link now actually opens the Program Builder. It was sending you to the More screen's Profile tab instead — the link worked, it just pointed at a tab name that no longer existed, so you landed somewhere real and wrong. The same link on the session-select recommendation card had the same problem.",
    ],
  },
  {
    version: "1.305.1",
    date: "2026-08-13",
    changes: [
      "Internal: a lookup table the app needs to read your ring's motion data was being shipped inside the app's own JavaScript, where anyone could fetch it without signing in. It is now served only to a signed-in session and cached on your phone, so step detection still works offline once the app has been online once.",
    ],
  },
  {
    version: "1.305.0",
    date: "2026-08-13",
    changes: [
      "The app no longer calls the Oura Cloud on its own. Since your ring moved onto our own Bluetooth key in July, that connection has been dead — but every finished workout and every app open still tried it, waited for it to be refused, and wrote an error nobody could act on. Your heart-rate data comes from the ring over Bluetooth and is unaffected.",
      "None of your Oura history is touched — everything synced before July is still there.",
    ],
  },
  {
    version: "1.304.3",
    date: "2026-08-13",
    changes: [
      "Internal: the server stopped logging a security warning on every restart that did not apply to it. Nothing was actually wrong, and a warning that is always there is one nobody reads. The real version of that problem — a stored login token the server can no longer unlock — now says so instead of failing with a confusing \"invalid token\" message.",
    ],
  },
  {
    version: "1.304.2",
    date: "2026-08-13",
    changes: [
      "Your ring's data is now processed once per sync instead of once per batch of it — the check meant to do that had been reading as \"always\" rather than \"only at the end\", so a single sync did the same work several times over.",
      "The admin Redecode tool also runs off the main thread now. It walks your whole ring history, and until now it did that where it could slow everything else down.",
      "Barcode lookups now record their failures. When barcode scanning stopped working earlier today there was nothing in the logs to explain it, because that one route never reported anything.",
    ],
  },
  {
    version: "1.304.1",
    date: "2026-08-13",
    changes: [
      "The server now processes your ring data on a separate thread. Even after the last few releases cut that job from half an hour to about two minutes, anything you did during those two minutes could still be slow or fail — a sync landing at the wrong moment got an error and made the ring send everything again. It no longer competes with the rest of the app.",
    ],
  },
  {
    version: "1.304.0",
    date: "2026-08-13",
    changes: [
      "Your Sleep Score's heart-rate and HRV parts now compare against your last two weeks instead of your whole history. Your HRV has roughly doubled and your resting heart rate has dropped a lot since you started — measured against the all-time average, almost every night looked better than baseline and scored a flat 100, which is why those two stopped telling you anything.",
      "Expect those two parts of the score to move around now, and a genuinely poor night to score lower than it used to.",
    ],
  },
  {
    version: "1.303.3",
    date: "2026-08-13",
    changes: [
      "Internal: closed a gap where ring data could be left unprocessed. If the server restarted between a sync arriving and it being processed, the next sync only covered its own data, so the stranded readings were never rolled up into your sleep and heart-rate history.",
    ],
  },
  {
    version: "1.303.2",
    date: "2026-08-13",
    changes: [
      "Fixed the app going slow for a few minutes after every update. The previous release stopped the server reprocessing all your ring history on each sync, but a fresh server still had no record of how far it had got, so it redid the lot once per deploy — about six minutes of everything being slow, every time. That progress marker is now saved, so a restart picks up where it left off.",
    ],
  },
  {
    version: "1.303.1",
    date: "2026-08-13",
    changes: [
      "Internal: when the AI food scan fails, the failure is now recorded where it can be seen. It was only ever written to the server console, so a scan that kept failing was invisible unless someone went looking by hand.",
    ],
  },
  {
    version: "1.303.0",
    date: "2026-08-13",
    changes: [
      "The app should stop going slow for stretches at a time. Every time the ring synced, the server re-processed the last 35 days of ring data from scratch — about a million records — to take in the few minutes that were actually new. Those passes take longer than the gap between syncs, so they ran back to back and blocked everything else: scanning food, saving a workout, even screens that touch no data at all could sit there for a minute or more. It now only re-processes what changed.",
    ],
  },
  {
    version: "1.302.3",
    date: "2026-08-13",
    changes: [
      "Barcode scanning now tells you when the food database is down, instead of saying the product isn't in it. Open Food Facts had an outage today and every scan came back as \"no match found\" — which sent you off to type the item in by hand for no reason. Scanning a photo and entering manually still work either way.",
    ],
  },
  {
    version: "1.302.2",
    date: "2026-08-13",
    changes: [
      "Fixed heart-rate readings going missing during a workout. If the chest strap ever sent two readings stamped at the same second, the whole batch around them was rejected — losing up to 5,000 points at once, not just the repeated one. The strap then retried and failed the same way, so those readings were gone for good.",
    ],
  },
  {
    version: "1.302.1",
    date: "2026-08-13",
    changes: [
      "Fixed a check-in that could disappear behind a \"saved\" message. If you tapped Save in the first few seconds after opening the app — while it was still upgrading its on-device database, which it does once after every update — the write reached nothing and nothing was queued to send. It now waits for the database, and if it genuinely cannot use it, saves straight to the server instead.",
      "The morning and readiness check-ins now close the moment you tap Save. They used to sit on \"Saving…\" until the on-device write finished, which meant waiting behind whatever the background sync was doing — up to a couple of minutes on a bad morning. The save still completes, just not while you watch it.",
    ],
  },
  {
    version: "1.302.0",
    date: "2026-08-12",
    changes: [
      "Removed the old chat screen that nothing in the app linked to any more. Every chat entry point already went to Coach; this was a second copy sitting behind it with its own AI route.",
      "Read-aloud is gone with it. It could only ever be started from that unreachable screen, so it has not been usable for some time.",
    ],
  },
  {
    version: "1.301.0",
    date: "2026-08-12",
    changes: [
      "A deload week now lightens every exercise in the session, not just the ones the AI wrote a prescription for. Accessories used to stay at full weight, and a session whose prescription had expired stayed at full weight entirely — so a deload week could reduce nothing at all.",
      "Expect deload weeks to feel noticeably easier than they did.",
      "Reverting to full weights still works for these exercises, the same as before.",
    ],
  },
  {
    version: "1.300.0",
    date: "2026-08-12",
    changes: [
      "Prescribed weights now follow your last real session instead of your all-time best. If you deliberately drop the weight to work on form, the app comes down with you — before, the all-time PR always won, so no number of lighter sessions could ever lower what it asked for. Your PR record is untouched; only the prescription changed.",
      "The flip side, so it is not a surprise: one light or interrupted session will now lower the next prescription too.",
      "Deload sessions are skipped when working this out, so a deload week no longer throws away the real session before it.",
      "Fixed the target weight showing 0 kg, and the weight dial starting at zero, for the whole session after a deload.",
    ],
  },
  {
    version: "1.299.0",
    date: "2026-08-12",
    changes: [
      "A planned meal can be logged in one tap. Open the plan card, expand the meals, and \"I ate this\" writes every ingredient into your day — so the plan finally does something on the day it is for, instead of telling you what to eat and then playing no part in it.",
      "Each ingredient lands in your food library as a reusable item rather than a one-off portion, so \"Cooked quinoa\" is something you can log again at any weight.",
      "A meal already logged shows as logged instead of offering to log it twice, and it goes into the bucket the plan intended — logging the 7am breakfast at 3pm still files it under breakfast.",
    ],
  },

  {
    version: "1.298.0",
    date: "2026-08-12",
    changes: [
      "You can reorder meals and tell a meal what to change while you are still building the plan, not only after saving it. Both controls existed on a saved plan and were missing from the setup screen where you actually first see the meals.",
      "Moving a meal in the setup screen re-splits the day around the new order, the same as it does on a saved plan — a meal that lands next to your training time gets more carbs, and its portions are resized to match.",
      "Batch recipes read more clearly. A recipe now makes \"portions\" while an ingredient is measured in \"servings\" of that food, so the two are no longer the same word meaning different things, and the totals show the whole batch and one portion side by side.",
    ],
  },

  {
    version: "1.297.0",
    date: "2026-08-12",
    changes: [
      "Your macro targets tell you when they do not add up to your calorie goal, and offer to fix it in one tap. They were four independent boxes with nothing keeping them in agreement — 150g protein, 180g carbs and 60g fat is 1,860 calories, so beside a 1,750 goal every meal plan read \"over by 110\" for reasons that had nothing to do with the food.",
      "Fixed a rounding mismatch that would have made the meal plan tell you your macros still did not add up straight after you had made them add up.",
    ],
  },

  {
    version: "1.296.0",
    date: "2026-08-12",
    changes: [
      "The meal plan card shows how today is actually going, not just what the plan asks for. Its three macro bars were drawn completely full no matter what the number beside them said — they looked like progress and were not. They now fill with what you have eaten, and mark anything you have gone past.",
    ],
  },

  {
    version: "1.295.0",
    date: "2026-08-12",
    changes: [
      "A meal plan can now add food to one of your own meals instead of just shrinking it. Putting a saved meal into a slot only ever resized what was already in it, so a protein ice cream — milk and whey, no carbohydrate source at all \u2014 could never reach a carb target however it was portioned. It now asks for something that belongs with the meal: in testing it added frozen banana to the ice cream and landed on target exactly.",
      "It only keeps the addition if it genuinely helps. A token ingredient that improves the fit by a fraction is thrown away, because fewer ingredients is a better meal, and if the suggestion fails the meal keeps the honest gap it had before.",
    ],
  },
  {
    version: "1.294.0",
    date: "2026-08-12",
    changes: [
      "You can tell a plan meal what to change. \"Make it vegetarian\", \"swap the rice for potato\" \u2014 it rewrites that one meal and keeps the rest of it, instead of throwing it away and suggesting something unrelated. Read the ingredients afterwards; an instruction steers the AI, it does not guarantee anything.",
      "Meals can be moved earlier or later. Moving one is not just a relabel \u2014 a meal that ends up next to your training time gets more carbs and a meal that moves away gets fewer, so the whole day is re-split around the new order.",
    ],
  },
  {
    version: "1.293.0",
    date: "2026-08-12",
    changes: [
      "Adding a food while building a meal now works offline, and the food appears everywhere straight away. Adding one by hand, from the food database, or by estimate all went straight to the server and nowhere else \u2014 so it was missing from your Food Library sheet until a cache expired, invisible to the offline search in the same screen, and impossible at all with no signal.",
      "A food-database result whose macros do not add up to its own calorie figure now says so. These entries are filled in field by field by different people, so a yogurt can claim 123 calories beside macros that come to 164 \u2014 the numbers stand as given, but the row no longer looks verified.",
      "A food found by searching the database is no longer recorded as if you had scanned its barcode.",
    ],
  },
  {
    version: "1.292.1",
    date: "2026-08-12",
    changes: [
      "Sleep bed/wake times going forward are now computed with a more accurate clock correction — tested against real recent nights, this moves them a small, consistent amount (a few minutes) rather than the changing-every-sync behaviour some nights showed before. Existing sleep history will be corrected separately.",
    ],
  },
  {
    version: "1.292.0",
    date: "2026-08-12",
    changes: [
      "A saved meal can say how many servings it makes. A batch recipe — protein ice cream that fills two bowls, a tray of overnight oats — was stored as if the whole batch were one meal, so a meal plan put the entire tub in one slot. Set \"Makes 2 servings\" and the card shows one bowl's macros, logging it logs one bowl, and a meal plan takes one bowl.",
      "Every meal you already saved counts as one serving, so nothing you have changes until you say otherwise.",
    ],
  },
  {
    version: "1.291.0",
    date: "2026-08-12",
    changes: [
      "Searching the food database actually returns the food you asked for now. \"Milk\" was coming back with cream cheese, cheddar and processed cheese — the database matches on ingredient lists, and all of those contain milk. Results are also filtered to products sold in Australia, so you get Coles, Woolworths and Chobani instead of French and Moroccan brands you cannot buy.",
      "Ingredient quantities take servings again, not just grams. Each ingredient has a srv/g switch — two scoops of whey, or 137 g of chicken, whichever you actually mean. It shows what one serving weighs so \"1 serving\" is never a mystery.",
      "The food database stopped saying it was not responding so often. We were asking it faster than it allows and it was refusing us; it now gets asked once you stop typing, and a refusal is retried before you are told anything.",
      "Sheet headers put the ✕ alone in the top-right corner, with the buttons on their own full-width row beneath. The ✕ was crowding the New Meal button.",
    ],
  },
  {
    version: "1.290.2",
    date: "2026-08-12",
    changes: [
      "The Oura card on More shows your ring's real battery percentage again. It had been reading \"Not live\" for over a month, because it was still asking Oura's cloud for a number that stopped updating when the ring moved to a direct connection. It now reads the same live value the Health tab does, and only says \"Not live\" when there genuinely is no reading.",
    ],
  },
  {
    version: "1.290.1",
    date: "2026-08-12",
    changes: [
      "Removed the ring-battery icon from the Home header. The ring's battery still shows on the Health tab's Ring Status card, which reads the live value from the ring itself.",
    ],
  },
  {
    version: "1.290.0",
    date: "2026-08-12",
    changes: [
      "Building a saved meal can now search a real food database, not just the foods you had already saved. Searching \"greek yogurt\" used to return whatever four things happened to be in your library; it now returns branded products with their macros. If the database is slow or down it says so instead of showing an empty list.",
      "Anything you search for can also be worked out by the app directly — one tap estimates the macros, saves it to your foods, and adds it to the meal, so nothing is a dead end.",
      "Ingredients in a saved meal are set in grams now, instead of a whole-number multiplier that could only go 1×, 2×, 3×. Each line shows its own protein, carbs and fat, with a running total for the meal.",
      "A saved meal's calories are now a pill you can pick out at a glance, rather than one number in a run-on line.",
      "Fixed the close X sitting on top of the New Meal button at the top of a sheet. Every sheet in the app now keeps that corner clear.",
      "Fixed a serving size like \"1 glass (200 ml)\" being read as one gram, which divided a scanned product's macros by a hundred.",
    ],
  },
  {
    version: "1.289.1",
    date: "2026-08-11",
    changes: [
      "Meals you kept from your own library or typed in are now marked as yours on the review step. They looked identical to the AI's suggestions, so it was easy to hit regenerate and replace your own food by accident.",
      "The meal plan card now lists what each meal is actually made of, and when to eat it, instead of just a name and its macros.",
    ],
  },
  {
    version: "1.289.0",
    date: "2026-08-11",
    changes: [
      "Meals you type into a plan now get their macros looked up, using the same estimate that reads a photo of your food. \"200 g chicken with rice and broccoli\" becomes a real meal the plan keeps exactly and resizes to fit — not just a hint about the kind of food to suggest. If it cannot work out the macros it says so and falls back to steering.",
      "Saved Meals redesigned. Tap a meal to see every ingredient with its weight and its own macros, instead of a name and a bare \"x1\". Each meal shows how its calories split across protein, carbs and fat.",
      "Deleting a saved meal now asks first. The bin was a small icon between two other small icons and deleted on the first tap.",
      "Select several saved meals at once to delete them together.",
    ],
  },
  {
    version: "1.288.0",
    date: "2026-08-11",
    changes: [
      "You can edit a saved meal plan now. Manage plan → Edit meals lets you swap, reroll or rename any single meal without rebuilding the whole plan. This did not work before because saving a plan threw away what each meal was actually made of — plans now keep their ingredients, so there is something to change.",
      "New setup step: build a plan around meals you already eat. Pick meals from your library and they go in exactly as saved, with the portions resized to fit the day; or just describe what you usually eat and the plan leans that way. At least one slot always stays open for the plan to work with.",
      "Swapping a meal in for a saved one keeps its macros honest — portions are resized to that slot's target, and any gap is shown rather than papered over.",
      "Meal plans remember their suggested meal times, so a saved plan can tell you when to eat rather than just what.",
    ],
  },
  {
    version: "1.287.0",
    date: "2026-08-11",
    changes: [
      "Meal plan portions are now sized to actually hit your macros. The AI picks the food; the gram weights are worked out in code afterwards, so protein and carbs land on target instead of a meal being 200 kcal out in either direction.",
      "A training day and a rest day now get different portions of the same meal — more rice on a training day — rather than one fixed portion that could only ever suit one of them. That is what was making a split plan permanently show \"adjust portions to close the gap\".",
      "New: regenerate a single meal instead of the whole plan. Tap the refresh icon on any meal and only that one is replaced, on both day types, with everything else left alone.",
      "Each meal now shows a bar per macro — calories, protein, carbs, fat — against what it was aiming for, with a running day total above the list, so you can see what swapping a meal does before you accept it.",
      "Manage plan does a lot more: change how many meals you split into, change your training time, or bring an old plan up to your current calorie target. None of those cost an AI call — they re-split the same totals instantly.",
      "Fixed: if your saved macros did not add up to your saved calorie goal, a plan was being built against two numbers that could not both be met, and always looked wrong by the difference. It now fits carbs to the calorie goal and says so.",
    ],
  },
  {
    version: "1.286.0",
    date: "2026-08-11",
    changes: [
      "The volume part of your Activity Score no longer moves its own goalposts. It was scoring you against the median of your own past sessions, so getting stronger raised the bar by exactly as much and the number never budged. It now scores against a fixed per-session target, which means a heavy week finally reads differently from a light one.",
    ],
  },
  {
    version: "1.285.0",
    date: "2026-08-11",
    changes: [
      "The \"move every hour\" part of your Activity Score now measures your waking day. It was counting movement in any hour of the 24, including while you slept, but comparing that against a 15-hour waking goal — so it read 100 every day no matter what you did. It now counts only the hours you are actually up, which means it can finally tell an active day from a sedentary one.",
    ],
  },
  {
    version: "1.284.0",
    date: "2026-08-11",
    changes: [
      "Your Activity Score can tell a big training week from a quiet one again. The strength target was set to 3 sessions a week — a general health floor, not a target for how you actually train — so it read 100 every single day and took the volume target with it. Nearly half the score could not move. It is now 5, and both parts respond. Expect the number to sit lower than it did: an ordinary week should no longer look like your best one.",
    ],
  },
  {
    version: "1.283.0",
    date: "2026-08-11",
    changes: [
      "Meal plans now break each meal into its actual ingredients with weights, the same way scanning a photo of your food does. Saving a meal to your library saves those ingredients, so you can adjust one of them later instead of getting an all-or-nothing blob.",
      "Fixed: the \"Save to my meals\" switch on a new plan looked like it worked and did nothing at all.",
      "Each meal now shows what its ingredients actually add up to next to what it was aiming for, and flags the ones that miss by a lot rather than quietly pretending they match.",
      "New Manage plan sheet: rename a plan, switch it off without deleting it, or delete it. Tapping Manage used to start building a whole new plan instead.",
    ],
  },
  {
    version: "1.282.0",
    date: "2026-08-11",
    changes: [
      "New Meal Plan on the Nutrition tab. Tell it where you shop, anything you avoid, how many meals you want and when you usually train, and it builds a day of eating around the calorie target you already have — with carbs weighted toward the meals either side of training. Save it, edit it, and it shows as a card with the day's totals.",
      "You can give it a training-day and a rest-day version, with slightly fewer carbs on rest days and protein held the same.",
      "Anything you avoid is now a searchable list rather than something you type. Searching works on everyday words too — \"milk\" finds dairy, \"shellfish\" finds crustacean — and you can mark something as an allergy rather than just a preference. It is saved against you, not against one plan, so a new plan never forgets it.",
      "Before you save a plan you see every meal's ingredients next to anything you have marked as an allergy. Plans are written by AI, so read them — the app does not claim to have checked.",
      "About a month after building a plan, Nutrition asks whether it still fits, and tells you if your measured maintenance has moved since.",
      "Saved meals gained search, a count, and full macros per meal instead of just protein.",
      "Your meal plan works offline — it is stored on the device with the meal names and macros, not just references to them.",
    ],
  },
  {
    version: "1.281.0",
    date: "2026-08-11",
    changes: [
      "AI Coach can draw charts now. Ask to see your weight over time, or your volume by muscle, and you get the picture instead of a paragraph of numbers. Before this it had no way to draw one at all — and worse, it would sometimes answer a chart request with a colour-coded list that was meant to be the chart's legend, with no chart above it.",
    ],
  },
  {
    version: "1.280.0",
    date: "2026-08-11",
    changes: [
      "New Energy Balance card on Nutrition, Health and (optionally) Home: a five-band bar from well-under to well-over, showing calories eaten against calories burned and how that compares to what your goal actually asks for. Eating at maintenance while trying to lose now reads as over-eating rather than as a win, and an over-aggressive deficit reads red instead of looking like success.",
      "The app now measures your real maintenance calories from your own food logs against your weight trend, instead of using a textbook formula. It needs about two weeks of logging to calibrate and tells you how many days are left until then, rather than showing you a made-up number in the meantime. Once calibrated it shows a confidence level and keeps adjusting as you log.",
      "Your calorie target is one number again. The Nutrition tab and the Health tab had drifted 200 kcal apart because two different places stored it and only one of them was being updated.",
      "The Energy Budget card on Health had never actually appeared for anyone — it was registered on one tab and built on another, so it always rendered as nothing. It works now.",
      "The Calorie Nudge on Nutrition now suggests a target based on your measured maintenance rather than nudging your existing number up and down, so it no longer disagrees with the Energy Balance card sitting above it.",
      "You can add Energy Balance to Home from More > Home widgets, and hide, reorder or recolour it like any other card.",
    ],
  },
  {
    version: "1.279.2",
    date: "2026-08-11",
    changes: [
      "Your Activity Score no longer marks you down for not doing cardio on a lifting day. Zone-2 minutes need a sustained raised heart rate, which lifting with rest between sets rarely produces — so a training day scored a flat zero on that measure, at full weight, for a reason that had nothing to do with effort. On a day you lift and record no zone minutes, that measure now steps aside instead. Rest days are unchanged: a zero there still counts.",
    ],
  },
  {
    version: "1.279.1",
    date: "2026-08-11",
    changes: [
      "Taking a deload week from the home screen now actually lightens your sessions. Confirming one set the banner and suppressed PRs, but the prescribed weights and sets came out identical to a normal week — so for up to seven days you trained at full intensity believing you had backed off. The pre-workout Deload button was already doing this correctly; both now go through the same reduction.",
    ],
  },
  {
    version: "1.279.0",
    date: "2026-08-10",
    changes: [
      "AI Coach pickers are now instant. When it shows you a list — your sessions, your exercises, replacements for one — it no longer writes that list out itself; the app reads it straight from your data. A question that took nine or ten seconds a day ago now answers in about one, and the list is guaranteed to match what is actually in your program.",
      "Typing a message while AI Coach has a list open no longer breaks the conversation. It used to wedge permanently — every following message came back as \"Something went wrong\", and asking again could not fix it. Changing your mind mid-list is now just a normal thing to do.",
    ],
  },
  {
    version: "1.278.0",
    date: "2026-08-10",
    changes: [
      "Fixed a meal type you could never delete. If you logged food against a meal type and then deleted that log, the meal type refused to go — pointing at an entry you could no longer see, with no way to clear it. Meal types with logs you can still see are unchanged: they stay protected.",
    ],
  },
  {
    version: "1.277.3",
    date: "2026-08-10",
    changes: [
      "Signing out now clears the device properly. Two of the three sign-out buttons left everything behind, and even the one that worked was missing seven tables — your heart-rate samples, sleep rollups and running prescriptions stayed on the phone. Nobody could see them while you were the only account on the device, but they should never have been there.",
    ],
  },
  {
    version: "1.277.2",
    date: "2026-08-10",
    changes: [
      "Two small controls are easier to hit: the camera button on your profile photo, and the Deload badge on an exercise in the pre-workout list. The badge is very slightly taller; the camera button looks the same and just has more room around it.",
    ],
  },
  {
    version: "1.277.1",
    date: "2026-08-09",
    changes: [
      "AI Coach is about three times faster. A question that took nine or ten seconds to come back now takes under three. Nothing about its answers changed — it was spending most of that time thinking to itself before replying.",
      "The ring battery moved off the date line and into the icon row at the top right of Home, as an icon only — the percentage is still there if you long-press or use a screen reader. The date line was too crowded.",
    ],
  },
  {
    version: "1.277.0",
    date: "2026-08-09",
    changes: [
      "The \"Fatigue detected\" card now tells you why. Tap \"Why this recommendation?\" and it shows the two numbers that raised it — your readiness score and your training load against your four-week average — along with the thresholds each one crossed, and what taking the deload week actually does.",
    ],
  },
  {
    version: "1.276.4",
    date: "2026-08-09",
    changes: [
      "The little dots under the session, guided-walk and run-type carousels are easier to hit. They were 7 px wide with nothing around them; they now carry a proper touch area and sit slightly further apart, while looking the same size.",
    ],
  },
  {
    version: "1.276.3",
    date: "2026-08-09",
    changes: [
      "Deleting something no longer has it reappear for a minute. A layer of browser caching sat underneath the app's own and could not be cleared by it, so on some screens a removed row came back on the next refresh and looked like a sync delay.",
    ],
  },
  {
    version: "1.276.2",
    date: "2026-08-09",
    changes: [
      "Every icon-only button in the app now tells a screen reader what it does — back arrows, the send button, the profile photo picker and a dozen more announced as just \"button\" before. The sign-in fields and both chat boxes gained proper labels too, so their name no longer disappears the moment you start typing.",
    ],
  },
  {
    version: "1.276.1",
    date: "2026-08-09",
    changes: [
      "The heart-rate chart, zone breakdown and HR-coloured route line in an activity's detail sheet now actually appear. They had never rendered for any activity — the request behind them was rejected before it reached the server, and the screen showed the same empty state it shows when there genuinely is no data.",
      "Re-opening an activity, or the AI Coach history, now shows what you saw last time straight away instead of a blank panel while it reloads.",
    ],
  },
  {
    version: "1.276.0",
    date: "2026-08-09",
    changes: [
      "Ask AI Coach to swap in an exercise the app has never heard of — a Jefferson curl, say — and it can now add it and make the swap in one confirmation. The card shows what it will record the new exercise as training, because those muscles are what drive your deload and recovery, so you can check them before anything is written.",
      "Undoing an exercise swap now puts back the link to the original exercise, not just its name. Before, an undone swap left the row displaying the old name while still pointing at the replacement underneath.",
    ],
  },
  {
    version: "1.275.3",
    date: "2026-08-09",
    changes: [
      "Small grey text on grey chips is a shade darker in light theme, so it now meets the accessibility contrast minimum. The step is deliberately tiny and should look the same to you.",
    ],
  },
  {
    version: "1.275.2",
    date: "2026-08-09",
    changes: [
      "Logging an activity now rejects impossible numbers instead of storing them. A mistyped duration could previously save a single walk lasting weeks, and every weekly total quietly absorbed it.",
    ],
  },
  {
    version: "1.275.1",
    date: "2026-08-09",
    changes: [
      "The home header now shows your day and greets you by your own clock. If your profile timezone was not Brisbane it could show tomorrow's date and say \"Good morning\" in the evening, and the week strip and streak card bucketed days the same wrong way.",
    ],
  },
  {
    version: "1.275.0",
    date: "2026-08-09",
    changes: [
      "Swapping an exercise with AI Coach now finishes. Pick the exercise, and it shows you a list of replacements that train the same muscles and avoid anything you have flagged as injured — instead of asking what you want in text and leaving you with nothing to tap.",
      "Coach no longer prints the names of its own internal lookups at the end of an answer.",
      "Saving a readiness check-in now refreshes the session it affects, so a check-in with nothing sore clears a deload recommendation instead of leaving yesterday's on screen.",
    ],
  },
  {
    version: "1.274.1",
    date: "2026-08-09",
    changes: [
      "Body Battery now starts the day on your readiness score straight away. It used to open on your sleep score and quietly re-anchor to a different number once you visited the Health screen, so the two Home cards disagreed for the first part of the morning.",
    ],
  },
  {
    version: "1.274.0",
    date: "2026-08-09",
    changes: [
      "Tell AI Coach you are beaten up and it can start your deload week there and then, or call one off that has already started. It shows you how early it is — how far into the cycle you are — and warns you that anything logged today stops counting toward the block. Undoable, and it puts the sessions back.",
      "A long question above a Coach picker now wraps to two lines instead of being cut off mid-sentence.",
    ],
  },
  {
    version: "1.273.0",
    date: "2026-08-09",
    changes: [
      "AI Coach can now change your periodisation — cycle length, phase model, phase mode. Because this one can move you backwards through a block you have already earned, it does not confirm in the chat: it opens its own screen showing exactly what you would lose, and the button has to be held rather than tapped.",
      "Ask for a change without saying how much (\"bump my calories a bit\") and Coach gives you a dial to set it on, with the difference from your current value shown.",
      "Ask Coach for something it deliberately does not do — building a whole new program, logging a run — and it points you at the screen that does, instead of apologising.",
      "Comparisons of a handful of things now come back as a chart with the options underneath doubling as its legend; longer lists skip the chart, which was unreadable at phone width.",
    ],
  },
  {
    version: "1.272.0",
    date: "2026-08-09",
    changes: [
      "AI Coach can now change more than your program: calorie and macro targets, and your steps and water goals. Same confirmation as before — you see the before and after, and nothing is written until you tap Apply.",
      "Tell Coach about an injury in plain words (\"my left shoulder is bothering me\") and it logs it. Your next session weighs it when deciding load, exactly as it does for an injury you enter yourself — Coach records it and lets the app do the rest.",
      "Say you're recovered and it clears the injury.",
      "A change that has drifted since Coach suggested it is now refused rather than applied over the top — if you changed a goal elsewhere in the meantime, Coach asks again instead of overwriting you.",
    ],
  },
  {
    version: "1.271.0",
    date: "2026-08-09",
    changes: [
      "AI Coach replaces the old AI chat. It opens as its own screen and can now show you things to tap — your sessions, your exercises — instead of asking you to type names back at it.",
      "It can change your program. Ask it to swap an exercise and it shows you exactly what would change, what that costs you (which muscles you stop training, which record stops progressing), and nothing is written until you tap Apply. Every change can be undone until your next workout.",
      "Coach remembers. A history view lists every change you've made and your recent conversations.",
      "Nutrition and training questions are now checked against the web rather than answered from memory, with links to where the numbers came from.",
      "Fixed every on/off switch in the app rendering as a black circle instead of a toggle — including the ones in the goal-recommendation sheet.",
    ],
  },
  {
    version: "1.270.32",
    date: "2026-08-09",
    changes: [
      "Fixed the \"Today's Timeline\" home widget showing yesterday's bed/wake times until you restarted the app after a ring sync finished — it now catches up live, the same fix already shipped for the Sleep and Health screens.",
    ],
  },
  {
    version: "1.270.31",
    date: "2026-08-08",
    changes: [
      "The app no longer talks to the server before you have signed in. Opening it to the login screen used to fire 22 requests that were all rejected, including one that kicked off an Oura sync — wasted time and battery on the slowest moment of a cold start.",
    ],
  },
  {
    version: "1.270.30",
    date: "2026-08-08",
    changes: [
      "Your ring's battery level now shows on the Home header. The chip existed but was reading the Oura Cloud value, which has been frozen since the ring was re-keyed — so it never appeared at all.",
    ],
  },
  {
    version: "1.270.29",
    date: "2026-08-08",
    changes: [
      "Dates and times across the app now render in the timezone set in your profile, not the one your phone happens to be in. Previously nothing on screen could read your setting, so anything showing a specific moment drifted when you travelled.",
    ],
  },
  {
    version: "1.270.28",
    date: "2026-08-08",
    changes: [
      "The Deload choice has moved off Home onto the pre-workout screen, beside the session-length picker — you now pick it while looking at the session it applies to, and can change your mind without backing out.",
    ],
  },
  {
    version: "1.270.27",
    date: "2026-08-08",
    changes: [
      "A completed session now carries a COMPLETED stamp across its muscle diagram instead of a banner above it, and the Front/Back labels are gone — the silhouettes already say which is which.",
      "Fixed brand-coloured tints across More, Profile, the set cards and the workout builder rendering as the wrong colour (a green tint came out salmon). It was only visible in the light theme.",
    ],
  },
  {
    version: "1.270.26",
    date: "2026-08-08",
    changes: [
      "The \"rest was adequate\" marker on a set now means your heart rate actually came down, and shows nothing when the ring did not sample enough to tell. It used to pass any set whose sampled heart rate was under 120 — which, with a ring, was every set ever recorded.",
    ],
  },
  {
    version: "1.270.25",
    date: "2026-08-08",
    changes: [
      "Steps are now placed at the time you actually took them. When the ring caught up on buffered history, up to half an hour of walking was being squeezed into a couple of minutes — which is how a single minute came to show 1,555 steps. Daily totals were roughly right; the timeline was not.",
      "A physically impossible step window is now discarded rather than added to your day.",
    ],
  },
  {
    version: "1.270.24",
    date: "2026-08-08",
    changes: [
      "Your Year Review no longer reports your most-trained lift as dropping to zero when the last time you trained it was a deload week.",
    ],
  },
  {
    version: "1.270.23",
    date: "2026-08-08",
    changes: [
      "The \"name this activity\" sheet no longer appears by itself when a Guided Walk finishes. Auto-detection now throws away a detection that was already running when you started a walk, activity or workout, instead of letting it finish and ask you to name it.",
    ],
  },
  {
    version: "1.270.22",
    date: "2026-08-08",
    changes: [
      "The date labels under the strength-trend chart no longer show a day earlier than the session they belong to when your device is set to a timezone behind UTC.",
    ],
  },
  {
    version: "1.270.21",
    date: "2026-08-08",
    changes: [
      "The \"we detected a walk/run — save it?\" sheet now saves to the phone first and syncs after, so it works offline and the activity appears immediately instead of waiting for the server.",
      "Detected activities are now filed under the correct calendar day, and their start/end times recorded as your wall time rather than the phone's clock — previously a device set to another timezone stored the wrong day and time permanently.",
    ],
  },
  {
    version: "1.270.20",
    date: "2026-08-08",
    changes: [
      "Buttons now meet the 48dp minimum tap size on mobile, up from 44px — including the tappable cards that were not covered before.",
      "The admin and ring-debug consoles now use a proper confirmation dialog instead of the browser's grey pop-up, so a destructive action states exactly what it will do.",
      "Replaced the last few emoji used as interface icons with real icons, and gave the leaderboard's \"closing in on you\" marker a label.",
    ],
  },
  {
    version: "1.270.19",
    date: "2026-08-08",
    changes: [
      "Fixed several places that were invisible in the light theme: the rings around your Home scores, the locked achievement tiles, the 60/70/80 markers on the Estimated 1RM bars, and the Sets/1RM toggle.",
      "Readiness bars, session scores and the alternative-session list now name their band (High / Moderate / Low) instead of only colouring the number.",
    ],
  },
  {
    version: "1.270.18",
    date: "2026-08-08",
    changes: [
      "Your calendar and streak now count a workout on the day you actually trained, using your own timezone. Previously an evening session could land on the next day for anyone outside Brisbane.",
    ],
  },
  {
    version: "1.270.17",
    date: "2026-08-08",
    changes: [
      "Expandable sections in Settings, Config, Goals and the workout builder now tell screen readers whether they are open or closed.",
      "The day arrows on the Nutrition screen are now labelled, instead of being announced as an unnamed button.",
    ],
  },
  {
    version: "1.270.16",
    date: "2026-08-08",
    changes: [
      "In light theme, the per-screen wallpaper no longer flashes its dark version for a moment when you open Health, Nutrition, More, Stats, Overview, workout selection or the session explainer.",
    ],
  },
  {
    version: "1.270.15",
    date: "2026-08-08",
    changes: [
      "The same database-error detail now gets recorded for failures in the many routes that don't catch their own errors — previously those reached you as a bare error with nothing logged at all.",
    ],
  },
  {
    version: "1.270.14",
    date: "2026-08-08",
    changes: [
      "A newly added exercise now shows up straight away in Config, workout selection, Stats and the injury-swap picker, instead of taking up to an hour to appear.",
      "Your heart-rate profile, health trends, muscle tonnage, profile details and the cardio/running stats pages also refresh promptly after a change rather than serving a cached copy for several minutes.",
    ],
  },
  {
    version: "1.270.13",
    date: "2026-08-08",
    changes: [
      "Finishing a run or walk now refreshes your all-time bests, run-type splits, walk segments and cardio trends straight away instead of leaving them on yesterday's numbers for six hours.",
      "Confirming a weigh-in from the scale now updates the weight card, progress card and the nutrition calorie header immediately.",
      "Sleep streak achievements refresh when new sleep data arrives, instead of waiting for some unrelated change to clear the cache.",
      "The \"+XP earned\" badge on the finished-workout screen no longer occasionally shows your entire lifetime XP as this session's gain.",
    ],
  },
  {
    version: "1.270.12",
    date: "2026-08-08",
    changes: [
      "Weekly Muscle Sets no longer shows the same muscle twice — abs work logged under the exercise library's \"core\" label used to appear as its own untargeted row while \"Abs\" sat next to it at 0 and coloured red. The muscle diagram above the list had always folded them together, so the two disagreed.",
      "The weekly volume and muscle tonnage trends fold the same synonyms, so one muscle is one row and one line.",
    ],
  },
  {
    version: "1.270.11",
    date: "2026-08-08",
    changes: [
      "Light theme's green is now actually applied — the light-mode colour had been written but never wired up, so brand-green text and icons rendered in the dark-theme green and were hard to read on white.",
      "Text on green buttons and badges now switches between black and white based on whichever is readable against your chosen accent colour, instead of always being white. Blue, cyan and gold in particular had near-invisible button labels.",
    ],
  },
  {
    version: "1.270.10",
    date: "2026-08-08",
    changes: [
      "Server errors now record the actual database error behind them, so the intermittent sync failures can be diagnosed from the logs instead of guessed at.",
    ],
  },
  {
    version: "1.270.9",
    date: "2026-08-08",
    changes: [
      "Dates are now validated everywhere they enter the app, so a malformed one returns a clear error instead of a blank 500 — and a phone whose sync cursor got corrupted is told what is wrong instead of retrying forever.",
      "Dates shown next to your exercises and recommendations no longer read a day early on a phone set to a timezone behind UTC.",
    ],
  },
  {
    version: "1.270.8",
    date: "2026-08-08",
    changes: [
      "Workouts and food items restored onto a new phone now come back complete — the sync was quietly dropping which program session a workout belonged to, whether it was a deload, and a food item's barcode.",
    ],
  },
  {
    version: "1.270.7",
    date: "2026-08-08",
    changes: [
      "A supplement renamed, added or switched off while offline no longer reverts when your phone next syncs, and a supplement deleted on one device now disappears on the others.",
    ],
  },
  {
    version: "1.270.6",
    date: "2026-08-08",
    changes: [
      "Closed a hole where a program could be pointed at another account's training blocks — their phase names and cycle structure could then show up on your workout screen, and their program name could surface in an error when you deleted your own phase set.",
    ],
  },
  {
    version: "1.270.5",
    date: "2026-08-08",
    changes: [
      "A workout finished offline now gets its per-set heart-rate breakdown once it syncs, the same as one finished online — before, that half of the recap was only ever filled in by a manual backfill.",
    ],
  },
  {
    version: "1.270.4",
    date: "2026-08-08",
    changes: [
      "Finishing a workout now pulls its heart-rate data in one pass on the server instead of the server calling itself over the network — a call that had been failing silently, leaving that workout's recap with no heart-rate breakdown until a manual backfill.",
    ],
  },
  {
    version: "1.270.3",
    date: "2026-08-08",
    changes: [
      "The \"session N of this phase\" count on your workout screen now recomputes from your real training history each time it is shown, so it can no longer sit on a stale number after a re-sync or a deleted session.",
    ],
  },
  {
    version: "1.270.2",
    date: "2026-08-08",
    changes: [
      "Fixed the workout card looking cramped — the recovery percentages had stopped scrolling and were pushing the body diagram up into the session name. They scroll again on a single line.",
    ],
  },
  {
    version: "1.270.1",
    date: "2026-08-08",
    changes: [
      "Removed the redundant \"Interval walk\" shortcut from the Log Activity sheet — Guided Walk already has its own entry point on the Cardio Hub screen.",
    ],
  },
  {
    version: "1.270.0",
    date: "2026-08-08",
    changes: [
      "Tapping a day on the training calendar now opens a full day screen you can swipe between days on — with that night's sleep and hypnogram, your whole body composition, the day's scores, and heart rate across the day. It used to be a small sheet with your workout and three numbers.",
    ],
  },
  {
    version: "1.269.2",
    date: "2026-08-07",
    changes: [
      "The recovery percentages on the workout card no longer scroll past — they sit still and wrap onto a second line, so every muscle is readable at a glance instead of being half cut off at the edges.",
    ],
  },
  {
    version: "1.269.1",
    date: "2026-08-07",
    changes: [
      "Increased bottom clearance on the Pause/Finish, End Test, and End Walk buttons during a tracked activity, fitness test, or guided walk, so they no longer sit flush against the gesture bar.",
    ],
  },
  {
    version: "1.269.0",
    date: "2026-08-07",
    changes: [
      "The workout screen's \"Other Activity\" row is now a \"Cardio Hub\" card — it matches the workout card above it and names what it leads to (Run, Walk, Log anything) instead of just being a grey bar.",
    ],
  },
  {
    version: "1.268.0",
    date: "2026-08-07",
    changes: [
      "Added fourteen new looks for the four home score cards (Readiness / Heart Rate / Sleep / Activity) — Bare, Watermark, Overlap, Squircle, Frosted, Pill row, Rail, Duotone rail, Footnote, No label, Accent rule, Divider, Band and Underline. Pick one under More → Home widgets → Score Card Style.",
    ],
  },
  {
    version: "1.267.19",
    date: "2026-08-07",
    changes: [
      "Fixed two cases where the pre-workout screen could keep showing an outdated plan for up to 6 hours: confirming an early deload from Home, and logging a new injury.",
    ],
  },
  {
    version: "1.267.18",
    date: "2026-08-07",
    changes: [
      "Fixed a bug where Home could briefly flash yesterday's date on load, most noticeable overnight — the header now always agrees with your device's calendar day.",
    ],
  },
  {
    version: "1.267.17",
    date: "2026-08-07",
    changes: [
      "Fixed the Body Battery card's \"How it moves\" panel always saying it opens at Readiness, even on mornings it actually opened at last night's Sleep score.",
    ],
  },
  {
    version: "1.267.16",
    date: "2026-08-07",
    changes: [
      "The \"Body temp elevated\" recommendation now shows the real numbers behind it — your actual temperature deviation, the alert threshold, and how many nights of baseline it's based on — instead of just a qualitative sentence.",
    ],
  },
  {
    version: "1.267.15",
    date: "2026-08-07",
    changes: [
      "Fixed the home \"Recommended Today\" card sometimes getting stuck showing \"Last: —\" for a well-established session instead of the real last-trained day.",
    ],
  },
  {
    version: "1.267.14",
    date: "2026-08-07",
    changes: [
      "Fixed the Body Battery chart's right-edge time label always saying \"now\" even when the underlying data was actually stale — it now shows the real time of the last reading.",
    ],
  },
  {
    version: "1.267.13",
    date: "2026-08-07",
    changes: [
      "Fixed manually choosing \"Deload\" on Home before an AI-driven session — it now actually reduces the prescribed weight/reps/rest instead of showing the same numbers as a full session.",
    ],
  },
  {
    version: "1.267.12",
    date: "2026-08-07",
    changes: [
      "The sore-muscle check-in now warns you when marking several sore muscles will lighten your entire session, not just the affected exercises.",
    ],
  },
  {
    version: "1.267.11",
    date: "2026-08-07",
    changes: [
      "Morning Check-in: Recovery and Sleep quality no longer start pre-filled with a guess derived from your Readiness/Sleep score — they open neutral until you actually answer. \"Motivation to train\" is replaced with a quick \"Anything going on?\" flag (feeling sick / alcohol / travel or poor sleep) that now also feeds the app's illness-aware training adjustments.",
    ],
  },
  {
    version: "1.267.10",
    date: "2026-08-07",
    changes: [
      "The Running screen's run-type carousel now has a themed icon and colour per type, and the separate Skip button is gone — swiping to a different run type is the pick.",
    ],
  },
  {
    version: "1.267.9",
    date: "2026-08-07",
    changes: [
      "Fixed deloaded sets inflating your estimated 1RM and personal records — a light deload set no longer gets scored as a genuine max-effort lift, whether it's one exercise or a whole deloaded session. Also corrected four personal records that had already been inflated by this bug.",
    ],
  },
  {
    version: "1.267.8",
    date: "2026-08-07",
    changes: [
      "Tapping a \"Woke up\" or \"Fell asleep\" card in Today's Timeline now opens that night's sleep detail directly, instead of doing nothing.",
    ],
  },
  {
    version: "1.267.7",
    date: "2026-08-06",
    changes: [
      "Fixed a bug where picking a different run type after skipping today's run could silently revert back to skipped on the APK.",
    ],
  },
  {
    version: "1.267.6",
    date: "2026-08-06",
    changes: [
      "Guided Walk's preset picker is now Long / Short / Custom — Custom remembers your own sets/fast/slow setup, and editing the steppers away from Long or Short now correctly shows Custom selected instead of silently claiming the wrong preset is active.",
    ],
  },
  {
    version: "1.267.5",
    date: "2026-08-06",
    changes: [
      "On days with no dedicated workout logged, the Cardiovascular screen now shows a \"Zone 1 minutes moved today\" credit — separate from the training quota, which still excludes Zone 1 as before.",
    ],
  },
  {
    version: "1.267.3",
    date: "2026-08-06",
    changes: [
      "The header refresh button on the pre-workout screen now stays visibly busy for as long as an AI prescription is actually regenerating, instead of flashing done while the real update is still in progress underneath it.",
    ],
  },
  {
    version: "1.267.2",
    date: "2026-08-06",
    changes: [
      "The exercise-summary/rest screen now shows the next exercise and its planned starting weight, so you can start thinking about it during the rest countdown.",
    ],
  },
  {
    version: "1.267.1",
    date: "2026-08-06",
    changes: [
      "The Sleep screen now has more to explore: a toggle between 14-day sleep-stage, bedtime, and wake-time trends, plus a skin temperature chart.",
    ],
  },
  {
    version: "1.267.0",
    date: "2026-08-06",
    changes: [
      "Sleep Score now applies an awake-time fragmentation cap: a night with an unusually high amount of time spent awake, compared to your own recent pattern, is capped lower even if duration, HRV and heart rate all looked normal. A clean night is unaffected and can still reach a perfect score — this only ever lowers a score, never raises one, and only once there's enough sleep history to know what's normal for you.",
    ],
  },
  {
    version: "1.266.11",
    date: "2026-08-06",
    changes: [
      "Fixed the sleep hypnogram sometimes appearing to be missing after a ring sync or redecode — the screen now picks up the new data right away instead of needing you to leave and come back.",
    ],
  },
  {
    version: "1.266.10",
    date: "2026-08-06",
    changes: [
      "The home screen's \"Heart Rate · Today\" chart line is smoother, and can now show a clearly-marked dashed estimate across short gaps in coverage.",
    ],
  },
  {
    version: "1.266.9",
    date: "2026-08-06",
    changes: [
      "You can now tap a meal card on the \"Today's Timeline\" (home and health screens) to jump straight to that day's food log.",
    ],
  },
  {
    version: "1.266.8",
    date: "2026-08-05",
    changes: [
      "The Workout tab's \"already trained today\" indication is now a clear, full-width \"Completed Today\" banner instead of a small icon and text you could easily miss.",
    ],
  },
  {
    version: "1.266.7",
    date: "2026-08-05",
    changes: [
      "Fixed the Workout tab's session card not showing \"trained today\" right after you finished a workout — it needed a tab switch or app reopen to catch up. It now updates the moment you're back.",
    ],
  },
  {
    version: "1.266.6",
    date: "2026-08-05",
    changes: [
      "Fixed automatic activity detection sometimes logging a second, overlapping walk/run while you were already in a Guided Walk or a manually-started activity. It already knew to stay quiet during a lifting workout — now it applies the same logic there too.",
    ],
  },
  {
    version: "1.266.5",
    date: "2026-08-05",
    changes: [
      "A Guided Walk now shows as \"Guided Walk\" on your home timeline instead of the generic \"Outdoor walking\" — the ring/strap segment data was already there, it just wasn't being shown.",
    ],
  },
  {
    version: "1.266.4",
    date: "2026-08-05",
    changes: [
      "Fixed the Body tab's \"Burned\" and \"Balance\" cards reading 0/no data on days with a real logged workout or walk. Both now use the same calorie-burned calculation that was already correct elsewhere in the app — including your strength workouts and walks/runs, not just Health Connect data.",
      "The home screen's nutrition ring and the nutrition tab's \"+N from cardio\" label pick up the same fix.",
    ],
  },
  {
    version: "1.266.3",
    date: "2026-08-05",
    changes: [
      "Fixed a visible scrollbar on the cardio page's right edge, plus the same issue on the year-in-review, stats, nutrition, more, session-select and health screens.",
    ],
  },
  {
    version: "1.266.2",
    date: "2026-08-05",
    changes: [
      "Fixed sleep times looking pushed back from your actual bedtime. The sleep list, its detail view, and the Body-tab sleep card were showing your bedtime with sleep-onset time already subtracted, instead of when you actually went to bed — matching a hint from the Hypnogram and home timeline, which already showed it correctly.",
      "Time to fall asleep is still shown, just next to the time range instead of hidden inside it.",
    ],
  },
  {
    version: "1.266.1",
    date: "2026-08-05",
    changes: [
      "Per-set and per-workout heart rate now get attributed as soon as a workout is completed, not only when you happen to open its recap. A session you never revisit used to keep zero heart-rate detail forever, even though the data existed.",
      "When your ring/strap data lands later than the workout itself, the session stays queued for the existing backfill instead of being marked done with nothing in it — so a later pass can still fill it in properly.",
    ],
  },
  {
    version: "1.266.0",
    date: "2026-08-05",
    changes: [
      "Picking a shorter session no longer costs you a disproportionate slice of it to warmup. Once the app has learned how long your warmups actually take, it was subtracting that whole figure from whatever budget you chose — so a 30-minute session handed over 9 of its minutes (30%) while a 60-minute one handed over the same 9 (15%), and the shorter session got trimmed harder to make up the difference.",
      "On the reported Push session that meant a 30-minute pick had 21 working minutes and lost three exercises. It now has 24 and loses one fewer.",
      "Your learned warmup is still used as-is for your session's normal length, and for the longer pick — it only gets capped when you have deliberately shortened the session below what it is set to.",
    ],
  },
  {
    version: "1.265.0",
    date: "2026-08-05",
    changes: [
      "Guided-walk summaries now show cadence, and show it first. The fast/slow average cards, the per-interval breakdown and the fast/slow history card all led with pace, which over a single 1–3 minute block is a small and noisy GPS sample. Step rate is the direct read on how hard you were working, so it takes the headline and pace sits beside it.",
      "Nothing new is being recorded — cadence was already measured per interval and saved with every walk, it just never made it onto the summary screen.",
      "A walk with no chest strap connected has no cadence to show and reads exactly as it did before: pace leads, nothing is blanked out.",
    ],
  },
  {
    version: "1.264.0",
    date: "2026-08-05",
    changes: [
      "New admin panel: Body Battery vs how recovered you said you felt. It sits under Day Review next to the Sleep Score one and works the same way — each day's end-of-day battery against that morning's recovery rating, how closely the two agree, and the days they disagree most about. Across your data they track each other properly, so this is here to notice if that ever stops being true after a model change.",
      "Internal only: the two calibration panels now share one engine and one card instead of two copies. The Sleep Score panel looks and behaves exactly as before.",
      "Both panels take their rating labels straight from the check-in screen now, so rewording a scale can't leave a panel describing your days with the old words.",
    ],
  },
  {
    version: "1.263.0",
    date: "2026-08-05",
    changes: [
      "New \"HRV vs volume\" trend on the Health screen. On days your overnight HRV came in above your own median you moved about 33% more weight — 5,799 kg against 4,376 kg. The existing \"Recovery vs strength\" view scores HRV against how heavy your lifts were relative to your best; this one scores it against how much total work you did, which is where your body actually seems to respond.",
      "It is shown as an observation and nothing acts on it. Measured across 30 days it is a real pattern, but not yet strong enough to trust as a rule — it needs about 60 days before anything should adjust your training on the strength of it.",
    ],
  },
  {
    version: "1.262.0",
    date: "2026-08-05",
    changes: [
      "New \"Bedtime vs sleep\" trend on the Health screen. Measured against your own last three months, this is the strongest relationship in everything the app records: every hour later you go to bed costs about 0.70 hours of sleep, and your wake time does not make it back. Before 22:00 you average 8.15 h; after 23:00, 6.92 h.",
      "The trend bars stopped putting a \"+\" in front of numbers that aren't changes. Hours slept, sleep efficiency and a 1–5 recovery rating are readings, not deltas — only the three views that genuinely compare against a baseline are signed now.",
    ],
  },
  {
    version: "1.261.0",
    date: "2026-08-05",
    changes: [
      "Everything that analyses your sleep now counts nights rather than rows. The ring stores one row per sleep window, so a ten-minute doze in front of the TV is stored exactly like a night — and on six of your 54 recorded dates that doze is what got used. 4 July was read as 0.1 hours of sleep instead of 8.2. That fed the sleep-vs-lifting chart, the last-meal-vs-sleep chart, the sleep figures on your progress card, your bedtime estimate, and everything the AI coach says about how you slept.",
      "The reverse case is fixed too: the night of 29 May was recorded as two rows either side of a wake-up, and was being read as a 4-hour night. It is one 6.5-hour night, and now counts as one.",
      "The under-slept signal that feeds your session recommendations had the same gap — a nap could pull it down by a third on its own, and a sleep row with no duration recorded was being counted as zero hours rather than ignored. Both fixed.",
      "Two nights still read short and cannot be recovered: 1 June and 4 June were only partly recorded, and 2–3 June have no sleep data at all.",
    ],
  },
  {
    version: "1.260.1",
    date: "2026-08-05",
    changes: [
      "Internal only, no visible change: the automated checks that run before anything ships were failing at random on a handful of heavy tests. They were not broken — they were just slower than the time limit allowed, so any busy moment tipped them over. That meant a red result had to be double-checked by hand every time, and it wasted a whole session once. Those tests now get a time limit matched to what they actually take.",
    ],
  },
  {
    version: "1.260.0",
    date: "2026-08-05",
    changes: [
      "Each set's heart rate now records which device measured it — chest strap, ring, or both. The column has existed since the feature shipped and was never filled in, across all 582 sets, so there was no way to tell strap-measured sets from ring-measured ones. That is the first thing worth knowing when a set's heart rate looks wrong, since the two differ under load.",
    ],
  },
  {
    version: "1.259.2",
    date: "2026-08-05",
    changes: [
      "Internal only, no visible change: the read-only view I use to audit your production data was filtering one table on the wrong column, so it reported that table as empty when it holds 573 rows. Nothing in the app was affected — but an audit run through it could reach the wrong conclusion, and one did. Fixed, with a test.",
    ],
  },
  {
    version: "1.259.1",
    date: "2026-08-05",
    changes: [
      "Two ring features that have never produced anything should start working. A database query was checking a column that nothing has ever filled in — so it always came back empty, and both things reading it quietly gave up. That is why your daytime-HRV model was never built (a Body Battery input) and why the device-metrics admin screen showed no days despite the ring uploading all day.",
    ],
  },
  {
    version: "1.259.0",
    date: "2026-08-05",
    changes: [
      "The ring and chest-strap \"Connected\" notifications are now quiet like the scale's — no status-bar icon, tucked at the bottom of the shade. Android needs some notification while they are running, so they cannot go away entirely.",
      "You now get told when either one is actually low. Below 35% the ring or strap posts a proper notification once — not on every reading, and not again until it has genuinely recovered or been charged. The ring checks every five minutes, so without that it would have nagged you 288 times a day.",
    ],
  },
  {
    version: "1.258.2",
    date: "2026-08-05",
    changes: [
      "Your health trend insights are now checked before they are shown. They were never tested — the app compared the best and worst group and wrote a confident sentence whenever they differed at all. Five of these were checked against your real data and every one fell apart: three were just both numbers drifting over the calendar together, and one pointed the wrong way. Insights now need enough days behind them, a result unlikely to be chance, and one that survives removing the calendar trend — and they tell you how many days they are based on. Expect several views to go quiet; that is the honest answer, and when one is withheld it now says why instead of \"no meaningful difference\".",
    ],
  },
  {
    version: "1.258.1",
    date: "2026-08-05",
    changes: [
      "Exercise demo GIFs and photos show again. The app's own security policy did not list the host they are served from, so the browser blocked every one — you only saw the exercises that happened to have a second copy stored on our own server.",
    ],
  },
  {
    version: "1.258.0",
    date: "2026-08-05",
    changes: [
      "Voice set-logging now works in the app. It never has: microphone permission was missing from the Android manifest, so the request failed before any prompt could appear and the button switched itself off the moment you pressed it — and even with permission, the app's embedded browser has no speech recognition of its own. It now uses Android's own recogniser. Say \"eighty kilos five reps\" and the dial and rep counter follow. If it cannot hear you or you deny the microphone, it says so instead of going quiet. Needs the new APK.",
    ],
  },
  {
    version: "1.257.3",
    date: "2026-08-05",
    changes: [
      "The scale's ongoing \"Connected — listening for weigh-ins\" notification no longer takes a status-bar icon or a normal spot in the shade. Android requires some notification while the service is running, so it cannot be removed outright, but it now sits collapsed at the bottom and out of the way. \"Weigh-in logged\" and the other one-off alerts are untouched — those are the ones worth telling you about. Needs the new APK.",
    ],
  },
  {
    version: "1.257.2",
    date: "2026-08-05",
    changes: [
      "Every workout's heart-rate summary — average, peak, best 1-minute recovery and rest-window HRV — has been failing to save since the feature shipped, so that table was empty for all 66 of your completed workouts. The rest-window HRV is a decimal and the column only accepts whole numbers, which made the database reject the entire row; the failure was logged where nobody could see it, and the workout screen looked normal either way. Fixed, and there is now a button under Admin → Tools to fill in the history.",
    ],
  },
  {
    version: "1.257.1",
    date: "2026-08-05",
    changes: [
      "The floating picture-in-picture window now keeps counting your rest after the last set of an exercise. It used to switch to a static \"Done — tap Next\" card at exactly that point, so backgrounding the app during that rest lost the countdown — the one moment the little window is most useful.",
    ],
  },
  {
    version: "1.257.0",
    date: "2026-08-05",
    changes: [
      "The More tab now refreshes when you come back to it. Every tab stays loaded in the background for speed, and More was the one that never re-fetched — so your profile, stats, season badges, friends feed, ring battery and sync status stayed as they were when the app started. Restarting the app was the only way to update them.",
      "The heart-rate strap now reconnects on its own. Both the app and the background service stop trying after a few minutes if the strap is unreachable, which is right while it is off your chest — but nothing ever started trying again, so putting the strap on after opening the app did nothing until a restart. It now retries while the app is open, when you switch back to it, and when a workout starts.",
      "Pairing a strap now connects it straight away instead of waiting for the next app start.",
    ],
  },
  {
    version: "1.256.4",
    date: "2026-08-04",
    changes: [
      "Fixed a timing hole where changing a workout's length at the same moment the app was generating its plan could leave the plan and its \"already applied\" marker describing two different things. The two are now written together, so they cannot disagree.",
    ],
  },
  {
    version: "1.256.3",
    date: "2026-08-04",
    changes: [
      "The last 21 places that could fail server-side without leaving a trace now record what went wrong. Routine things — a name you have already used, a calendar permission you have not granted — are deliberately still not recorded as faults, so real problems do not get buried in noise.",
    ],
  },
  {
    version: "1.256.2",
    date: "2026-08-04",
    changes: [
      "When something goes wrong on the server, it now gets recorded instead of vanishing. 80 of the app's screens and data endpoints previously failed with no trace at all, which is why a couple of recent faults could not be diagnosed. Nothing changes on any screen — it just means the next problem can actually be found.",
    ],
  },
  {
    version: "1.256.1",
    date: "2026-08-04",
    changes: [
      "When the app can't work out whether a newer version exists to install, it now records why instead of just going quiet — so a missing setting can be told apart from GitHub being briefly unreachable. Visible in the admin data-capture panel.",
    ],
  },
  {
    version: "1.256.0",
    date: "2026-08-04",
    changes: [
      "The “Update available” banner in More now only appears when there is genuinely a new app to install. It was comparing your installed app against the website's version, but almost every update reaches your phone through the web without reinstalling anything — so it was telling you to reinstall for changes you already had, on every single release. It now compares against the newest app file that was actually built, and it can finally tell you when you are up to date instead of just showing nothing.",
    ],
  },
  {
    version: "1.255.1",
    date: "2026-08-04",
    changes: [
      "Fixed a bug that could file your ring's step counts on days that had not happened yet — five days worth landed in the future once, then quietly corrected themselves as those dates arrived. Step readings are now placed using the closest available clock reading from the ring rather than the most recent one, and anything that still lands in the future is set aside and re-read on the next sync instead of being saved to the wrong day.",
    ],
  },
  {
    version: "1.255.0",
    date: "2026-08-04",
    changes: [
      "Navigation speed is now measured on the phone instead of guessed at. Every tap that changes screen records how long the new screen took to arrive, and whether it had been pre-loaded first. The numbers show up in the admin data-capture panel as one more row you can copy out — nothing to turn on, and nothing changes on any normal screen.",
    ],
  },
  {
    version: "1.254.1",
    date: "2026-08-04",
    changes: [
      "Four screens now load the page you are about to open before you tap it, so moving between them should feel quicker: finishing a workout back to session select, finishing an activity back to workout select, and the cardio exits from workout select and the running plan. Tapping a session other than the recommended one is still not pre-loaded — that one is a bigger change and is queued separately.",
    ],
  },
  {
    version: "1.254.0",
    date: "2026-08-04",
    changes: [
      "The guided interval walk now has a Treadmill mode. It skips GPS entirely rather than recording indoor noise, so an indoor walk no longer drags your pace and distance stats around — it saves with no distance or pace at all. Your fast and slow heart-rate stats still count it.",
    ],
  },
  {
    version: "1.253.3",
    date: "2026-08-04",
    changes: [
      "The skip button during a workout now asks before throwing away a set you are part-way through. It only asked in solo mode — in a normal program workout one tap jumped straight to the next exercise and took the in-progress set and rest timer with it. It still does not ask when there is nothing to lose.",
    ],
  },
  {
    version: "1.253.2",
    date: "2026-08-04",
    changes: [
      "Your weight trend now takes the lowest scale reading of the day rather than the first. If the first weigh-in happened to be with clothes on, it used to be locked in for the whole day with no way to correct it short of editing the weight by hand. A later, lighter reading now replaces it. On a normal day the fasted morning weigh-in is already the lowest, so nothing changes.",
    ],
  },
  {
    version: "1.253.1",
    date: "2026-08-04",
    changes: [
      "Body Battery is now stricter about when it admits it does not have enough heart-rate data. The first morning on the new model recorded 30 readings in four hours and the battery moved three points — a flat line that looked like a calm day rather than an unmeasured one — and it still passed as trustworthy. The threshold has been raised so days like that say \"Limited data\".",
    ],
  },
  {
    version: "1.253.0",
    date: "2026-08-04",
    changes: [
      "Body Battery now uses the highest heart rate you have actually reached rather than an age formula. The formula assumed 190 when your real peak over three months is 168, and because effort is measured against that ceiling, everything you did read as easier than it was — the battery barely drained. Over the last 36 days it ended above 80 on half of them and sat pinned at 100 on 14. It now ends around 50 on a typical day.",
      "Body Battery recharges at half the old rate while you rest. The old rate could refill the entire tank in about four hours of sitting still, which is why it was so often full.",
      "Body Battery now tells you when your ring did not record enough heart rate to trust the day's line. The ring stops sampling when you are still, and on roughly one day in five that produced a nearly flat line that looked like a genuinely calm day. Those days now say \"Limited data\" instead of presenting a number as measured.",
    ],
  },
  {
    version: "1.252.9",
    date: "2026-08-04",
    changes: [
      "Fixed a serious sync fault: body measurements — weight, steps, macros, water, heart rate and HRV — could not be saved to your phone or pulled down from the server. Two database statements were left short of the columns they were writing when body-composition fields were added for the scale, so every one of those writes failed on the device.",
    ],
  },
  {
    version: "1.252.8",
    date: "2026-08-03",
    changes: [
      "Fixed: a phone call or other mid-night wake-up could make a night's recorded bedtime jump hours later than it really was, discarding the real sleep you got beforehand. That earlier sleep is now kept, with the interruption counted as awake time instead.",
    ],
  },
  {
    version: "1.252.7",
    date: "2026-08-03",
    changes: [
      "Fixed: the \"Update available\" banner in More was stuck on permanently, even right after installing the newest app. The app's build number had been frozen at an old value, so it always looked out of date. Takes effect once you install the next APK.",
    ],
  },
  {
    version: "1.252.6",
    date: "2026-08-03",
    changes: [
      "Fixed: after your training phase moved, the prescription card and the session list could keep showing the old phase for up to a minute. Both now refresh straight away.",
    ],
  },
  {
    version: "1.252.5",
    date: "2026-08-03",
    changes: [
      "Fixed: the workout preview sheet showed a kilogram target for bodyweight exercises — a number with no relation to anything you have lifted. It now shows a rep target, matching the rest of the app.",
    ],
  },
  {
    version: "1.252.4",
    date: "2026-08-03",
    changes: [
      "Fixed: the Year in Review could name a bodyweight movement as your biggest lift of the year, and show it in kilograms — a pull-up outranked a real bench press because bodyweight strength is measured in reps, not weight. Bodyweight records now read as a rep max, and the headline PR is picked from lifts that carry actual weight.",
      "Fixed: the deload explanation showed a kilogram target for bodyweight exercises, which was a number you never lifted.",
    ],
  },
  {
    version: "1.252.3",
    date: "2026-08-03",
    changes: [
      "Admin → Tools → Additional tools has a new check that says whether the app's neural models are being served from cloud storage or from the code repo.",
    ],
  },
  {
    version: "1.252.2",
    date: "2026-08-03",
    changes: [
      "A workout that hasn't uploaded yet now counts towards your streak and shows on the home week strip straight away, instead of waiting for the next sync.",
    ],
  },
  {
    version: "1.252.1",
    date: "2026-08-03",
    changes: [
      "Fixed: sleep, activity and scale times were shown in your phone's timezone rather than your own, so they would read hours off if the phone's zone ever differed — while travelling, for instance.",
    ],
  },
  {
    version: "1.252.0",
    date: "2026-08-03",
    changes: [
      "Auto-apply now actually moves you between training phases. It only ever set a flag before, so four of five session types had been sitting in accumulation since late June against prescriptions already written for intensification loads.",
      "When a phase moves automatically, the prescription card explains why — the signals that earned it, the thresholds they were measured against, and what the load change is for.",
      "Deloads still ask before applying. A forced transition (one a session cap broke a tie on, rather than your lifts earning it) also still asks.",
    ],
  },
  {
    version: "1.251.2",
    date: "2026-08-02",
    changes: [
      "The first tap on Health, Workout, Nutrition or More is quicker — the app now loads those screens' code quietly in the background once the home screen has settled, instead of waiting until you tap.",
    ],
  },
  {
    version: "1.251.1",
    date: "2026-08-02",
    changes: [
      "Sleep staging now expects REM to come back round roughly every 95 minutes, the way sleep cycles actually run, instead of assuming it simply builds up as the night goes on.",
    ],
  },
  {
    version: "1.251.0",
    date: "2026-08-02",
    changes: [
      "Sleep staging now also reads how much your blood-oxygen wobbles within each five minutes — irregular breathing in REM shows up there, and it is the first staging signal that does not come from your heartbeat.",
    ],
  },
  {
    version: "1.250.12",
    date: "2026-08-02",
    changes: [
      "The app no longer names the ring's vendor in everyday screens — heart rate, readiness and check-ins now just describe the data. Connecting the ring still names it, because that is what you are connecting to.",
      "Fixed: the morning check-in labelled the app's own readiness score as the ring's.",
    ],
  },
  {
    version: "1.250.11",
    date: "2026-08-02",
    changes: [
      "The training calendar now shows workouts and activities saved on your phone straight away, instead of waiting for them to reach the server.",
    ],
  },
  {
    version: "1.250.10",
    date: "2026-08-02",
    changes: [
      "A guided walk that measured no cadence no longer saves an empty cadence record, which made the activity look like it had cadence data when it had none.",
    ],
  },
  {
    version: "1.250.9",
    date: "2026-08-02",
    changes: [
      "Readiness breakdown: a factor that is still learning your baseline now shows how much it counts (%) instead of a number that looked like a score — a user with no resting-HR data saw \"Resting heart rate 88\". Those factors also sort last instead of mixing in among real scores.",
    ],
  },
  {
    version: "1.250.8",
    date: "2026-08-02",
    changes: [
      "Fixed: a recorded bed period with no actual sleep in it could be treated as last night, which dropped your real night's sleep out of the readiness score.",
    ],
  },
  {
    version: "1.250.7",
    date: "2026-08-02",
    changes: [
      "Fixed: if a second person wearing an Oura ring used the app, their sleep could silently fail to save because it collided with another user's night.",
    ],
  },
  {
    version: "1.250.6",
    date: "2026-08-02",
    changes: [
      "Ring data maintenance no longer rewrites rows it isn't changing, which was quietly growing the database's indexes on every pass.",
    ],
  },
  {
    version: "1.250.5",
    date: "2026-08-02",
    changes: [
      "Admin: the Oura BLE page now shows the on-device raw store's row counts, disk use and low-disk flag — the numbers the operations runbook asks for.",
    ],
  },
  {
    version: "1.250.4",
    date: "2026-08-02",
    changes: [
      "Runs and walks now save your heart rate on the activity, not just treadmill sessions.",
      "Fixed: an activity that recorded no distance could fail to save its heart rate and calories too.",
    ],
  },
  {
    version: "1.250.3",
    date: "2026-08-02",
    changes: [
      "Fixed: the heart-rate strap card said \"Connecting…\" forever, even long after the app had stopped trying. It now tells you whether the strap is connecting, retrying or not connected, and there's a Connect button to retry without restarting the app.",
    ],
  },
  {
    version: "1.250.2",
    date: "2026-08-02",
    changes: [
      "Fixed: Body Battery could jump part-way through the morning as it re-anchored from last night's sleep to today's readiness, shifting the whole day's curve. It now settles once and stays put, and says \"provisional\" while it's still on the early-morning fallback.",
    ],
  },
  {
    version: "1.250.1",
    date: "2026-08-02",
    changes: [
      "Fixed: accepting a phase change emptied your AI prescription card with no way to get it back. The card now shows \"Preparing your AI workout…\" and a fresh prescription for the new phase arrives on its own.",
    ],
  },
  {
    version: "1.250.0",
    date: "2026-08-02",
    changes: [
      "Readiness now works without a ring. If the app only has your phone's health data it computes a score from what it does have, labelled so you can see it's built on part of the usual picture, instead of showing nothing at all.",
      "Your readiness history and the wake-up entry on your day timeline fill in from that score too, so those screens are no longer blank without a ring.",
      "Sleep from Health Connect now merges with ring data night by night instead of whichever arrived first winning, and it keeps the sleep-stage graph when your phone provides one.",
    ],
  },
  {
    version: "1.249.6",
    date: "2026-08-02",
    changes: [
      "Fixed: the on-device database failed part of its startup check every time the app opened, which made syncing slower and less reliable than it should be.",
      "Sync messages now tell you when something actually failed versus when the app is just waiting before its next retry.",
    ],
  },
  {
    version: "1.249.5",
    date: "2026-08-02",
    changes: [
      "Fixed: a guided walk could fail to sync and never reach your training calendar. Any walk stuck this way will send once you pull to sync — tap Retry on the sync-health card if it shows one.",
    ],
  },
  {
    version: "1.249.4",
    date: "2026-08-01",
    changes: [
      "Fixed: the scale's \"weighing you…\" toast could pop up just from switching to the Home tab, with nobody on the scale.",
    ],
  },
  {
    version: "1.249.3",
    date: "2026-08-01",
    changes: [
      "The scale now asks for any weigh-ins it may have saved on its own if a connection attempt was too slow to catch one live, instead of that reading being lost.",
    ],
  },
  {
    version: "1.249.2",
    date: "2026-08-01",
    changes: [
      "Fixed: the \"weighing you…\" scale toast could still get stuck on screen in one more case — a background reconnect right after a successful weigh-in.",
    ],
  },
  {
    version: "1.249.1",
    date: "2026-08-01",
    changes: [
      "The scale now stays connected while you're on the Home screen, like the heart-rate strap, so a weigh-in registers faster and is less likely to be missed.",
      "Fixed: a weigh-in could occasionally be logged twice, and the \"weighing you…\" toast could get stuck on screen after a reading was already captured.",
      "Fixed: the scale could occasionally try to connect to a nearby unrelated Bluetooth device instead of your paired scale.",
      "Fixed: a stale progress bar could show underneath the scale's success/failure toast.",
    ],
  },
  {
    version: "1.249.0",
    date: "2026-07-31",
    changes: [
      "The heart stats card's +/- comparison is now a compact colored number right next to each stat instead of a separate line of text.",
      "The Running screen now shows a \"By run type\" card with your average pace, distance, and heart rate for each run type you've completed (tempo, easy, long, etc.) — covers runs started from the Running screen's picker.",
      "Interval walk now shows a \"Your fast / slow blocks\" card with your average pace, distance, and heart rate for fast and slow blocks across your past interval walks.",
    ],
  },
  {
    version: "1.248.0",
    date: "2026-07-31",
    changes: [
      "Fixed: right after opening the Running screen, the run-type carousel could show a different run type than the recommendation card below it — they now always match.",
      "Fixed: the active run screen's timer sat under the status bar and the Pause/Finish buttons sat too close to the bottom edge — both now have proper clearance.",
      "The heart stats card on the Cardiovascular home screen now covers the last 30 days (was 7) and shows how your resting, average, and max heart rate compare to the previous 30 days.",
      "Interval walk now lets you swipe between the Standard and Quick presets in a carousel, matching the Running screen's picker, instead of two stacked buttons.",
    ],
  },
  {
    version: "1.247.0",
    date: "2026-07-30",
    changes: [
      "Fixed: an AI-recommended phase change (e.g. moving up to Intensification) could silently mark itself \"Dismissed\" after sitting unanswered for a week, with no prompt or notice — it now always waits for you to Move or Skip it yourself, no matter how long it sits.",
      "The next AI workout plan is now generated right before you start that session instead of right after you finish the previous one, so it's never more than a few minutes stale.",
      "The AI Periodization card on Health → Training now shows how many days since you last trained each session instead of an Auto/Ready status dot.",
    ],
  },
  {
    version: "1.246.9",
    date: "2026-07-30",
    changes: [
      "The scale now detects a weigh-in starting faster, giving it a better chance of catching the reading before you step off.",
      "Experimental: the app now also tries to recover any recent weigh-ins the scale saved on its own if a connection was missed — this is unverified and may not do anything yet depending on what the scale actually supports.",
    ],
  },
  {
    version: "1.246.8",
    date: "2026-07-30",
    changes: [
      "You'll now get a notification if a scale weigh-in couldn't be captured after a few tries, instead of it failing silently — tap it as a reminder to step back on the scale.",
      "The scale now tries one more time before giving up on a weigh-in, and the retry notification tells you to stay on the scale rather than just saying \"Retrying…\".",
    ],
  },
  {
    version: "1.246.7",
    date: "2026-07-30",
    changes: [
      "Fixed: a scale weigh-in could still go unread even with the previous stalled-connection fix in place, if the scale's own handshake response arrived but no real reading followed it — the app now keeps watching for a stall after that handshake instead of only checking once at the start.",
    ],
  },
  {
    version: "1.246.6",
    date: "2026-07-30",
    changes: [
      "Fixed: the very first scale weigh-in of a session could go unread even while standing on the scale the whole time — the app now detects a stalled connection and retries automatically instead of waiting out the full timeout.",
    ],
  },
  {
    version: "1.246.5",
    date: "2026-07-30",
    changes: [
      "AI-adaptive programs now show \"Phase · Session N\" instead of a meaningless \"Cycle 1/1\" on the pre-workout screen, workout header, session picker, and recommendation card — those programs don't have a fixed cycle count, so the old label never actually meant anything.",
      "The AI prescription card on the pre-workout screen no longer pops in and shifts the exercise list a couple seconds after opening — it now shows instantly from your last-known plan while it quietly checks for anything new.",
    ],
  },
  {
    version: "1.246.4",
    date: "2026-07-30",
    changes: [
      "The heart-rate strap card now shows a live connection status — Not connected (it only connects during workouts), Connecting, Connected · on your chest, or Connected without chest contact — so a paired strap never reads as permanently connected.",
    ],
  },
  {
    version: "1.246.2",
    date: "2026-07-30",
    changes: [
      "Deactivating an account now takes effect within a day of that person continuing to use the app, instead of waiting up to a week for their login to be reissued. This happens quietly in the background — nobody gets signed out or asked to log in again because of it.",
    ],
  },
  {
    version: "1.246.1",
    date: "2026-07-30",
    changes: [
      "Fixed: skipping today's run hid the run-type carousel entirely, leaving only a \"Back to Cardio\" dead end — swiping to a different run type or adjusting the duration now works after a skip too, same as before skipping.",
      "Fixed: the \"Recommended\" badge and reason text on the run-type carousel were clipped off — the card is now tall enough to show them fully.",
    ],
  },
  {
    version: "1.246.0",
    date: "2026-07-30",
    changes: [
      "The run-type picker on the Running screen is now a swipeable carousel, like choosing a workout session — and it highlights whichever run type would do the most to close your biggest open heart-rate-zone gap for the week (e.g. suggesting an interval session when you still owe Zone 4/5 time).",
      "Fixed: reloading the Running screen shortly after changing your run type or duration could still show your old choice for up to a minute before catching up.",
    ],
  },
  {
    version: "1.245.0",
    date: "2026-07-30",
    changes: [
      "Skipping today's prescribed run now offers a real alternative instead of just leaving — pick a different run type (recovery, easy, long, tempo, interval) or adjust the duration ±10 minutes, and the app re-prescribes it with the same safety checks as its own suggestions.",
      "Setting up a running plan now always asks for your default session length, not just when choosing a fixed-time plan.",
      "The Cardiovascular hub's \"How much time do you have?\" button is now hidden once you have a running plan — the Running screen's own duration picker covers that.",
      "Fixed: choosing a different run type or duration could silently revert back to the original suggestion if you reloaded the page before starting.",
    ],
  },
  {
    version: "1.244.0",
    date: "2026-07-30",
    changes: [
      "Your Running screen now shows a \"Your bests\" card — best 1K, best 5K, best average pace, and longest run — pulled from your run history.",
      "The Cardiovascular hub's zone-minutes card now has a Today / This week toggle, matching the one Steps already had.",
      "Skipping today's run no longer leaves you stuck on a dead-end screen — there's now a button back to the Cardiovascular hub.",
      "Leaving a run or other tracked activity mid-recording (hardware back button or switching tabs) now asks you to confirm before discarding it, the same protection guided walks and workouts already had.",
    ],
  },
  {
    version: "1.243.2",
    date: "2026-07-30",
    changes: [
      "New: background scale sync now shows a \"X.X kg logged\" notification after a normal weigh-in, instead of no confirmation at all once the syncing notification disappeared.",
      "Fixed: a genuine second weigh-in taken within about 2 minutes of the first could get silently missed while background sync was still cooling down after the scale's own post-use settling period. That cooldown is now much shorter.",
    ],
  },
  {
    version: "1.243.1",
    date: "2026-07-29",
    changes: [
      "A guided walk's current phase (fast, slow, warm up, cool down) and its countdown now show in the Android status-bar pill while the app is backgrounded — same live pill your runs already get, so you can check where you're up to without opening the app.",
    ],
  },
  {
    version: "1.243.0",
    date: "2026-07-30",
    changes: [
      "Nightly body temperature is now measured properly. The ring reports several temperature probes at the same instant, and all of them were being fed to the nightly calculation as if they were readings taken one after another — so a night's worth of readings looked like four times as many, spread across the same timestamps. It also mixed in a second sensor stream whose values land on a half-degree grid, which is why 19 of the last 21 nights came out as exact whole numbers. Nightly temperature now uses the sleep sensor alone, one reading per moment.",
      "Because of that, the temperature part of your Readiness score and the illness signal had almost no ability to tell nights apart. Both should now respond to real changes. Past nights are recalculated as your ring data re-syncs.",
    ],
  },
  {
    version: "1.242.4",
    date: "2026-07-30",
    changes: [
      "Fixed: background scale sync could still fire a \"weigh-in detected\" notification every few minutes with nobody near the scale, even after the previous fix. Android's Bluetooth scan was occasionally re-delivering an old, no-longer-current sighting of the scale instead of a fresh one — it's now checked against its own timestamp and discarded if it isn't genuinely recent.",
    ],
  },
  {
    version: "1.242.3",
    date: "2026-07-30",
    changes: [
      "Fixed: signing in for the first time on a fresh app install could not complete. The sign-in page the app opens was itself behind the login check, so it bounced to the normal sign-in screen and lost the code that ties the browser back to the app — leaving the app waiting for a hand-back that never came. Signing in again on an install that had already worked was unaffected, which is why this went unnoticed.",
    ],
  },
  {
    version: "1.242.2",
    date: "2026-07-30",
    changes: [
      "Fixed: an abandoned run/walk/other-activity session could show a wildly inflated elapsed time (an old bug — one report showed over 25,000 minutes for a half-kilometre route). Reopening the app after killing it mid-activity now abandons a session that's been sitting for more than 12 hours instead of resuming its timer from wherever it was left.",
      "Fixed: three exercise names that were merged into their canonical version a couple of sessions ago (Cable Lat Pulldown, Straight Arm Pulldown, Cable Crunch) were still selectable when building or editing a program, which would have quietly split your history again. They no longer appear as options.",
      "Food logs opened offline now group correctly under their meal type (Breakfast, Lunch, etc.) even if you haven't opened the app in a while — previously the meal-type names could go stale offline once the on-device cache expired.",
    ],
  },
  {
    version: "1.242.1",
    date: "2026-07-30",
    changes: [
      "Starting a workout, opening a run or guided walk, and finishing a walk now load their next screen in the background beforehand, so tapping doesn't wait on the network. The home health cards already did this; these are the remaining places that didn't.",
    ],
  },
  {
    version: "1.242.0",
    date: "2026-07-30",
    changes: [
      "Fixed: background scale sync could get stuck retrying for many minutes if the scale woke up without being weighed (some scales briefly re-advertise from any nearby vibration). It now backs off for a couple of minutes after giving up, instead of restarting the whole retry cycle every time the scale stirs.",
      "New: a Body Composition card in Health > Body shows everything your scale measures beyond weight and body fat — skeletal muscle %, fat-free mass, muscle mass, bone mass, body water %, subcutaneous fat %, visceral fat index, protein %, BMR, and metabolic age — with a trend line, once you've weighed in with the scale.",
    ],
  },
  {
    version: "1.241.2",
    date: "2026-07-29",
    changes: [
      "The back arrow on the Readiness, Heart Rate, Sleep and Activity screens now works. It was visible and in the right place, but an invisible layer sat on top of it and swallowed every tap, so the Android back button was the only way out.",
      "Opening one of those screens directly — from a notification, or when the app restores onto it — and pressing back used to leave the app instead of returning to it. It now goes to the home screen.",
    ],
  },
  {
    version: "1.241.1",
    date: "2026-07-29",
    changes: [
      "Opening a screen no longer pauses before it moves. The animation was waiting on a fixed timer that had to expire before anything happened — so every screen froze for the same beat whether its content was ready or not, and usually it was ready long before. It now moves as soon as the screen is actually there.",
      "The four health cards on the home screen now load their detail page in the background before you tap, so opening one doesn't wait on the network.",
      "Screens no longer briefly overlap while one replaces the other, which made dense pages look smeared mid-animation.",
    ],
  },
  {
    version: "1.241.0",
    date: "2026-07-29",
    changes: [
      "Opening a screen now rises into place instead of sliding in from the side, and closing it drops back down — the Android convention, where sideways motion means \"another page at the same level\" and vertical means \"deeper in\". The travel is much shorter too, so a screen that takes a moment to fill in has far less distance over which that can show.",
      "Closing a screen used to cut instantly even though opening it animated. Every back button now mirrors the way its screen opened.",
      "Switching between the five main tabs now fades and settles into place rather than just cross-dissolving.",
    ],
  },
  {
    version: "1.240.4",
    date: "2026-07-29",
    changes: [
      "The app was writing a debug log for every single message passed between the web layer and the phone — including converting every database result to text just to print it, whether or not anything was watching. That was roughly a sixth of all the work the app's main thread was doing. It's now off.",
    ],
  },
  {
    version: "1.240.3",
    date: "2026-07-29",
    changes: [
      "The five main tabs all stay loaded so switching between them keeps your place — but the four you weren't looking at were still running their loading shimmers, spinners and meteors the whole time. They now pause the moment a tab goes off screen and resume when you come back to it.",
    ],
  },
  {
    version: "1.240.2",
    date: "2026-07-29",
    changes: [
      "The animated wallpaper was quietly costing the app a third of its speed. The stars were drawn in a way the phone couldn't hand off to its graphics chip, so it re-did that work every frame — on every screen, for as long as the app was open. The background looks the same; it just no longer competes with everything you tap. It also stops entirely while the app is in the background.",
    ],
  },
  {
    version: "1.240.1",
    date: "2026-07-29",
    changes: [
      "Opening a screen no longer pauses on the old one before sliding. The slide was waiting for the new screen to finish loading before it would start, so a slow screen looked frozen — it now moves straight away and the content fills in behind it.",
      "Switching between the five main tabs now crossfades instead of cutting.",
      "Reading your workout history from the phone's own database was doing one query per session and then one per exercise — over a hundred for three months of training, on the home screen, Health, and mid-workout. It's now three queries no matter how much history you have.",
    ],
  },
  {
    version: "1.240.0",
    date: "2026-07-29",
    changes: [
      "The guided walk's summary screen now shows a route map (colored by heart-rate zone, same as your other activities) and a \"fast average\" / \"slow average\" pace-and-heart-rate breakdown. Every fast and slow block is now saved with its own pace, heart rate, and distance — the same detail your lifts get per set — so future walks can be compared and averaged against each other.",
    ],
  },
  {
    version: "1.239.1",
    date: "2026-07-29",
    changes: [
      "The Health screen no longer loads all three of its tabs when it can only show you one. It was fetching Body, Training and Progress data every time it opened, then displaying a third of it. Each tab's data is now loaded when you actually switch to it, which cut the screen's requests by around a fifth.",
    ],
  },
  {
    version: "1.239.0",
    date: "2026-07-29",
    changes: [
      "Opening a screen from a card or button — a workout, a sleep or readiness detail, an activity — now slides in from the right and slides back out when you leave, instead of the new screen replacing the old one instantly. Switching between the five main tabs stays instant, which is how a native tab bar behaves.",
    ],
  },
  {
    version: "1.238.0",
    date: "2026-07-29",
    changes: [
      "Scale background sync no longer keeps a permanent \"Watching for scale…\" notification up — it now wakes only when you actually step on the scale, connects, syncs, and clears itself within a few seconds.",
    ],
  },
  {
    version: "1.237.0",
    date: "2026-07-29",
    changes: [
      "New: weigh in on the scale as many times a day as you like — your morning reading sets the trend line on your weight chart (the fasted, consistent number), and any later readings that day (e.g. an evening weigh-in) are recorded alongside it in Settings > Scale instead of overwriting it.",
    ],
  },
  {
    version: "1.236.0",
    date: "2026-07-29",
    changes: [
      "Fixed: weighing in with socks on (or any time the scale can't get a clean skin-contact reading) no longer produces a nonsense body-fat/water/muscle reading — your weight still saves, and body composition is skipped with a notification explaining why instead of silently writing a wrong number.",
    ],
  },
  {
    version: "1.235.0",
    date: "2026-07-29",
    changes: [
      "Exercise Readiness has been reworked. Sore muscles now show a body map beside the pills, and any muscle still recovering from recent training is marked sore for you \u2014 \"sore\" now means \"not recovered\". It uses the recovery curve rather than a flat clock, so a hard leg day still counts at 47 hours while a light one doesn't. Anything that feels fine, tap to remove.",
      "New Time Constraints section: Quick, Normal or Long, set to your session's own length give or take 30 minutes. Picking one rebuilds today's plan against that budget \u2014 a quick session drops the work you're already ahead on for the week rather than trimming everything to token sets. The same choice shows on the pre-workout screen, so both stay in step.",
      "Issues is now just the things that are actually issues: Heavy Legs and Low Motivation are gone, since one is muscle soreness and the other is an energy level, and both already have their own section. Sick/Unwell now does something \u2014 it recommends a rest day, and deloads the session if you train anyway.",
    ],
  },
  {
    version: "1.234.6",
    date: "2026-07-29",
    changes: [
      "Food items saved while offline are now checked against the same limits as ones saved online. They previously weren't checked at all — a non-numeric value silently became 0, and an impossible calorie count was stored as-is.",
    ],
  },
  {
    version: "1.234.5",
    date: "2026-07-29",
    changes: [
      "Fixed the HR-zone route coloring showing a single flat color for the whole route on logs without detailed pace data, instead of actually varying by effort — a date-parsing edge case was silently shifting every point's estimated time by hours.",
    ],
  },
  {
    version: "1.234.4",
    date: "2026-07-29",
    changes: [
      "Fixed the app taking a very long time to open, and sometimes showing an empty screen with no data. A change meant to make it start faster was serving a saved copy of the app that no longer matched the server, which made it reload itself over and over. It now always fetches a matching copy, as it did before.",
    ],
  },
  {
    version: "1.234.3",
    date: "2026-07-29",
    changes: [
      "HR-zone route coloring now also shows up right on the activity completion screen, not just when you look back at it later, and now also covers logs that don't have detailed pace data by assuming a steady effort across the whole route instead of leaving the line flat.",
    ],
  },
  {
    version: "1.234.2",
    date: "2026-07-29",
    changes: [
      "Step counting had three more faults behind the one fixed yesterday, all of which inflated your totals. The biggest: when the app counted steps live it used a raw motion-peak counter that also counts hand movement \u2014 an earlier test of that counter recorded 114 \"steps\" during a minute of cooking with no walking at all. Because that reading takes priority over the ring\u2019s own step model, it replaced the correct figure. Live counts now go through the same walking-rhythm filter used everywhere else. A guided walk on 29 July confirmed the ring\u2019s own model is accurate \u2014 3,716 steps against Samsung Health\u2019s 3,759, a 1.1% difference \u2014 so the live readings were the entire problem. Also fixed: two overlapping readings of the same walk were being added together instead of counted once, and a walk crossing midnight was credited in full to the first day while the second day counted the same minutes again.",
    ],
  },
  {
    version: "1.234.1",
    date: "2026-07-29",
    changes: [
      "Opening the app, and moving to screens outside the five main tabs, no longer waits for the server before anything appears. The app now shows you the last version of the screen straight away and refreshes it behind the scenes, instead of holding a blank screen until a request finishes travelling to Singapore and back.",
      "The app icon is no longer re-downloaded every time you change screen — it was a 26 kB file being fetched twice per screen, and on some screens it was the slowest request on them.",
    ],
  },
  {
    version: "1.234.0",
    date: "2026-07-29",
    changes: [
      "The guided walk's summary screen now shows a heart-rate chart with the fast and slow blocks shaded, so you can see at a glance where the effort actually was instead of just reading a bare number per interval.",
    ],
  },
  {
    version: "1.233.2",
    date: "2026-07-29",
    changes: [
      "The Health screen no longer sits blank for a second before it fills in. It was waiting on a call out to Oura's servers for your ring's battery and firmware — values that haven't changed since the ring was moved onto the direct Bluetooth connection, and that the screen was already ignoring in favour of the live Bluetooth reading. That call has been removed, so the screen now draws as fast as the rest of the app.",
    ],
  },
  {
    version: "1.233.1",
    date: "2026-07-29",
    changes: [
      "The rule keeping your main lift the heaviest movement now also applies to prescriptions that were already written before it shipped. Upper's tricep work was still showing 5 sets at a higher percentage than the incline bench because that plan was generated days earlier — it now corrects itself as soon as you open the session, rather than waiting for the plan to expire.",
    ],
  },
  {
    version: "1.233.0",
    date: "2026-07-29",
    changes: [
      "The guided interval walk now tracks a live map, distance, and pace — and pace, not heart rate, is the headline stat during a fast/slow phase, since heart rate alone doesn't reliably tell fast and slow apart on a walk. Route, splits, and per-phase pace are now saved with the walk, so a fast set and a slow set actually have numbers to compare.",
    ],
  },
  {
    version: "1.232.0",
    date: "2026-07-28",
    changes: [
      "Your main lift is now always the heaviest movement in the session. An isolation exercise could previously be prescribed a higher percentage than the compound it supports \u2014 tricep work outranking your incline bench, for instance \u2014 which is never the right shape for a session.",
      "Set counts now respect each exercise's role, with one deliberate exception: if a muscle is genuinely behind its weekly target, its exercise can still carry extra sets. Lagging muscles get corrected with more volume, never with a heavier bar.",
    ],
  },
  {
    version: "1.231.4",
    date: "2026-07-28",
    changes: [
      "Seven screens now show their contents the instant you open them instead of flashing a spinner first. The home timeline, a day's detail from the week strip, an exercise's history and heart-rate card, the activity picker, and the macro-target and food-logging panes all paint from what they showed you last time, then quietly update. Opening something you've already looked at should now feel immediate.",
    ],
  },
  {
    version: "1.231.3",
    date: "2026-07-28",
    changes: [
      "The route line on the activity map is now colored by heart-rate zone — blue through red — so you can see at a glance where you were pushing harder or easing off, instead of one flat color for the whole route.",
    ],
  },
  {
    version: "1.231.2",
    date: "2026-07-28",
    changes: [
      "The AI that plans your sessions is no longer told a bodyweight record is a weight. Pull-ups were being described to it as \"118 kg\" — an internal number that means nothing for a movement you can't load — which could skew what it prescribes. It now reads them as rep maxes, matching what you already see on screen.",
    ],
  },
  {
    version: "1.231.1",
    date: "2026-07-28",
    changes: [
      "Removed the small map credits line from the bottom of the activity route map, for a cleaner look.",
    ],
  },
  {
    version: "1.231.0",
    date: "2026-07-28",
    changes: [
      "The \"starting weights\" you enter when building a program now actually reach the bar. They never did — the number went into your personal records, which the workout screen doesn't read for working weights, so a lift with no history always opened at a hardcoded 60 kg regardless of what you'd typed.",
      "Your personal records are no longer rewritten when you review a program. Reviewing one used to overwrite them with whatever starting numbers were in the builder, with no check that the new value was actually better. Records now come only from what you've logged.",
      "The \"next workout\" card on the done screen and the session it previews can no longer disagree about a weight — both now work it out the same way.",
    ],
  },
  {
    version: "1.230.4",
    date: "2026-07-28",
    changes: [
      "The activity route map now uses a clearer, more detailed street-map style instead of the muted terrain-style tiles.",
    ],
  },
  {
    version: "1.230.3",
    date: "2026-07-28",
    changes: [
      "Bodyweight exercises now show a rep target instead of a kilogram weight when the app opens offline. The on-device database had no copy of the exercise catalogue, so anything read without a connection was assumed to be a weighted lift — pull-ups would briefly render as kg until the server responded. The catalogue is now mirrored on the phone and kept up to date whenever a workout loads.",
    ],
  },
  {
    version: "1.230.2",
    date: "2026-07-28",
    changes: [
      "Fixed the actual cause of the blank activity route map: the map's own background-caching logic was quietly blocked by a security policy that covered the map image itself but not the background request that fetches it, so every tile request silently failed. Both are now allowed.",
    ],
  },
  {
    version: "1.230.1",
    date: "2026-07-28",
    changes: [
      "Candidate fix for the activity route map still showing a blank grey background for some users even with a confirmed-valid map key and correct network config — the tile layer is now promoted to its own GPU layer to stop it being wiped by the same Samsung WebView compositor quirk documented elsewhere in this app. Not yet confirmed to resolve it on-device.",
    ],
  },
  {
    version: "1.230.0",
    date: "2026-07-28",
    changes: [
      "New: choose how long you've got before you train. A Short / Standard / Long picker on the pre-workout screen rebuilds today's plan around 30, your program's own budget, or 90 minutes \u2014 Standard is unchanged. A short session drops the exercises whose muscles are furthest ahead of their weekly target rather than cutting everything to two token sets, and a long one adds work where you're furthest behind, never past what you can recover from. The choice applies to today only and is never saved to your program.",
      "Fixed: the AI's numbers weren't actually reaching the bar on most sessions. Whenever it suggested moving to a new training phase, the whole prescription was set aside and the session quietly ran your base program instead \u2014 four of five sessions were affected. Its sets, reps and loads now apply straight away; the phase change itself still waits for you to accept it.",
      "Fixed: the AI could suggest \"moving\" to the phase you were already in, which reset your progress through that block every time you accepted it. That can no longer be produced or stored.",
      "Fixed: sessions were being planned shorter than they really take. The estimate skipped one rest period per exercise \u2014 about 7-8 minutes on a five-exercise session \u2014 which is why half of recent workouts ran past their time budget. Estimates now count every rest.",
      "Fixed: logging soreness in your check-in now changes today's workout straight away. Previously the plan could keep showing the pre-check-in numbers for hours, and a check-in logged after you'd opened the app that morning was ignored entirely.",
      "Fixed: an exercise can no longer be prescribed as a single working set.",
      "Fixed: the end-of-workout screen loads instantly on a revisit instead of showing \"Loading...\" on every card while it re-fetches everything at once.",
      "Heart-rate recovery after your sets is now summarised per exercise rather than set by set, and a set where your heart rate rose is no longer shown with a downward arrow and a green tick.",
    ],
  },
  {
    version: "1.229.3",
    date: "2026-07-28",
    changes: [
      "The Oura ring's live heart-rate loop no longer runs during a workout when the chest strap is already connected — it was draining the ring's battery for a reading that was never even shown, since the strap already wins over the ring whenever both are available. The ring now only kicks in to cover gaps where the strap isn't connected, and steps back down automatically once the strap reconnects.",
    ],
  },
  {
    version: "1.229.2",
    date: "2026-07-28",
    changes: [
      "Fixed step counts being badly inflated \u2014 28 July read 4,903 steps when the ring\u2019s own data says 1,578. When the app counts your steps live, it timed the count against the wrong signal: the steps came from the ring\u2019s motion sensor, but the start and end of the walk came from a separate signal that pauses whenever the ring powers its radio down. So a real walk was recorded as having happened in a fraction of the time it actually took \u2014 one on 28 July was logged as 3,605 steps in 13 minutes, and since a live count takes priority over the ring\u2019s own step model for the period it covers, that replaced the real figure. Walks are now timed by the same sensor data the steps are counted from, and any reading faster than the detector can physically produce is discarded. Three days (24, 27 and 28 July) still hold inflated totals from before this fix; correcting them is a separate step.",
    ],
  },
  {
    version: "1.229.1",
    date: "2026-07-28",
    changes: [
      "Your Activity Score is now recorded each day, so it builds a trend. It was being calculated every time you opened the app and then thrown away \u2014 the health trends chart was reading it from the Oura Cloud instead, which has recorded nothing since the ring moved to direct Bluetooth on 7 July. The score has been shown since v1.207.0 with no history behind it at all.",
    ],
  },
  {
    version: "1.229.0",
    date: "2026-07-27",
    changes: [
      "New: pair a Renpho body-composition scale directly over Bluetooth in Profile settings, no more relying on Health Connect for weight and body fat — now also captures skeletal muscle %, bone mass, body water %, protein %, BMR and more.",
      "Optional background sync — leave it on and a weigh-in reaches the app as soon as you step on the scale, without opening TrainingAI first.",
      "If a reading looks like a big jump from your usual weight (e.g. someone else used the scale), it's held for you to confirm or dismiss instead of being saved automatically.",
    ],
  },
  {
    version: "1.228.3",
    date: "2026-07-27",
    changes: [
      "Body temperature deviation is no longer reported while the ring's personal baseline is still warming up. The baseline starts from zero and takes about two weeks to settle, so early readings were meaningless \u2014 the app reported a body temperature deviation of +17.0\u00b0C on 9 July, and that figure was being fed verbatim to the AI health insight and shown on your day log. It is now withheld until the baseline has 14 nights behind it, the same threshold the illness radar already used.",
    ],
  },
  {
    version: "1.228.2",
    date: "2026-07-28",
    changes: [
      "Logging your last set now takes you straight to the exercise summary — no more \"all sets done, tap Complete\" screen sitting there to be spam-tapped while you're just trying to rest. The rest countdown ring now lives on the summary screen itself, so you still get the same visual feedback.",
    ],
  },
  {
    version: "1.228.1",
    date: "2026-07-28",
    changes: [
      "The heart-rate card no longer claims \"N stray high readings ignored\" when nothing was actually rejected — that number came from a counter that reported 3 or 4 on perfectly clean data regardless of whether your sensor had misread anything. It now shows your single highest reading alongside the corroborated max, and separately flags any readings thrown out as physiologically impossible, which is a real fault signal worth watching.",
    ],
  },
  {
    version: "1.228.0",
    date: "2026-07-27",
    changes: [
      "Added \"Intervals (Norwegian 4×4)\" as a new running-plan goal — 4×4-minute high-intensity intervals with active recovery, twice a week, with easy running filling the rest.",
    ],
  },
  {
    version: "1.227.3",
    date: "2026-07-27",
    changes: [
      "Bodyweight sets no longer record a target you were never given. A pull-up prescription is a rep target, not a percentage of your one-rep max \u2014 but the percentage that target was derived from was being stored as though it were the plan, next to an intensity measured on a different scale. Every bodyweight set therefore looked like you had overshot the plan by 14-18 points. The prescribed rep count is now recorded instead, for every exercise.",
    ],
  },
  {
    version: "1.227.2",
    date: "2026-07-27",
    changes: [
      "Live runs now show their progress in the Android status-bar pill \u2014 distance-so-far/target for a distance-goal run, time-remaining for a duration-goal run, or a plain elapsed clock for a freeform run. Toggle it from Profile \u2192 Preferences \u2192 Run in Status Bar.",
    ],
  },
  {
    version: "1.227.1",
    date: "2026-07-28",
    changes: [
      "Your max heart rate is now worked out in one place instead of three that disagreed. Different screens could anchor effort on different numbers \u2014 the split was hidden only because your observed max still sits below the age-based estimate, and the first reading above it would have made them diverge.",
      "A stray heart-rate spike can no longer set your max. Readings outside 30\u2013220 bpm are discarded as sensor errors, and the max has to be reached several times before it counts \u2014 previously the guided-walk and fitness-test targets took the single highest reading ever recorded, so one bad reading raised your targets permanently.",
      "Fitness-test results now report a corroborated peak and resting HR rather than the single highest and lowest samples, so one motion artefact no longer becomes your recorded peak.",
    ],
  },
  {
    version: "1.227.0",
    date: "2026-07-27",
    changes: [
      "Pull-ups and hanging leg raises now count toward your training volume. They were recording zero work \u2014 208 reps of yours were missing from your lifetime and weekly volume, and from the acute-vs-chronic load ratio that decides when to recommend a deload \u2014 even while the same sets were being scored at 82-88% intensity. A rep is now priced at your actual body weight times the share of it that movement lifts, which adds about 8,900 kg to your lifetime total.",
    ],
  },
  {
    version: "1.226.3",
    date: "2026-07-28",
    changes: [
      "Fixed the map on activity screens still showing a blank grey background for some users after the previous Thunderforest tile fix — the app now recovers automatically if the map key was pasted in as a full example URL instead of just the key itself.",
    ],
  },
  {
    version: "1.226.2",
    date: "2026-07-28",
    changes: [
      "Chest strap: the \"unreachable, retrying\" notification no longer nags forever when the strap just isn't being worn — it gives up quietly after a few minutes instead of repeating every 2 minutes all day. It also now shows the strap's battery % once connected, same as the ring.",
      "Fixed the daily digest wrongly claiming your weekly step goal was already met after only 1-2 days — it was comparing your weekly total against your daily target instead of the actual weekly target.",
      "The \"Your day in review is ready\" banner no longer shows first thing in the morning before there's anything to review — it now only appears in the evening.",
    ],
  },
  {
    version: "1.226.1",
    date: "2026-07-27",
    changes: [
      "Hardened the Thunderforest map-tile key against a stray space or newline picked up when it's pasted into the hosting dashboard — invisible there, but enough to make every tile request silently fail. The key is now trimmed before use.",
    ],
  },
  {
    version: "1.226.0",
    date: "2026-07-27",
    changes: [
      "The AI coach no longer tells you your Pull-Up one-rep max is 118 kg. Bodyweight exercises are tracked internally against a fixed reference weight, and that internal number was being quoted straight back at you in chat, in your prescription rationale and in your daily and weekly recaps. Ask about a pull-up PR now and you get \"6 reps\"; weighted lifts are unchanged.",
      "Bodyweight exercises can no longer unlock the 100 kg squat / bench / deadlift milestones by accident.",
    ],
  },
  {
    version: "1.225.0",
    date: "2026-07-27",
    changes: [
      "GPS activities with elevation data (mainly runs) now show an elevation-vs-distance chart on the activity detail sheet, alongside the existing elevation gain/loss numbers.",
    ],
  },
  {
    version: "1.224.0",
    date: "2026-07-27",
    changes: [
      "Runs now get their own live tracking screen: your heart rate and which zone you're in, distance and pace, splits and elevation gained so far, a live map, and your cadence, all in one place — and if today's run has a target zone, it tells you whether you're in it.",
    ],
  },
  {
    version: "1.223.0",
    date: "2026-07-27",
    changes: [
      "Sleep Scores from before 7 July were being marked down about 3 points every single night for no real reason. The ring's \"restlessness\" reading changed to a completely different scale when it switched to direct Bluetooth, and the score kept applying the old scale's penalty — which meant every earlier night took the maximum restlessness hit no matter how settled it actually was. Restlessness no longer feeds the score; how efficiently you slept and how long you were awake still do, and those never changed scale.",
    ],
  },
  {
    version: "1.222.0",
    date: "2026-07-27",
    changes: [
      "Your Sleep and Readiness scores can now be filled in for past days. Until now a score was only ever saved for the day you happened to open the app, so only 12 of 57 nights had one on record — which made any look back over your history read from a fifth of it.",
    ],
  },
  {
    version: "1.221.2",
    date: "2026-07-27",
    changes: [
      "Fixed the activity route map showing a blank grey background with the correct Thunderforest attribution but no actual map imagery — the app's security policy never allowed loading tile images from Thunderforest's domain, so every tile request was silently blocked.",
    ],
  },
  {
    version: "1.221.1",
    date: "2026-07-27",
    changes: [
      "The daytime-stress signal behind Body Battery's extra drain now uses our own model instead of Oura's, trained on your own overnight heart-rate and skin-temperature data. No visible change today — it needs a few days to learn from your data before it contributes anything, exactly like before.",
      "New Admin → Oura BLE → Comparison harness console: compares our own daytime-HRV estimate against the Polar H10 chest strap, the same way the existing heart-rate comparison does.",
    ],
  },
  {
    version: "1.221.0",
    date: "2026-07-27",
    changes: [
      "Fixed Body Battery sitting flat all day after an afternoon nap. The nap was being treated as the moment you woke up, so every heart-rate reading from earlier in the day was thrown away and the battery just held yesterday's number — which looked like a real measurement rather than missing data. On 26 July that discarded 164 readings.",
    ],
  },
  {
    version: "1.220.0",
    date: "2026-07-27",
    changes: [
      "Naps no longer drag down your sleep quality trend or your weekly recap's average sleep score. A 20-minute afternoon doze was being scored as if it were a night's sleep in those two places, which also fed the AI's view of how you'd been sleeping when it planned your sessions.",
      "New in Admin → Day Review: your Sleep Score for each night next to the rating you gave it the next morning, so you can see where the model disagrees with you. Your rating still doesn't affect the score — this is purely a record to tune against.",
    ],
  },
  {
    version: "1.219.0",
    date: "2026-07-27",
    changes: [
      "Bodyweight exercises now show your strength as a rep max instead of a kilogram figure. A pull-up 1RM in kg was never a weight you lifted — it was an internal number — so pull-ups, hanging leg raises and the rest now read \"6 RM\" across the overview, history, trend charts and the in-workout cards.",
      "Fixed a fake Pull-Up personal record. An internal change in early July made bodyweight strength jump about 40% overnight with no change in your actual performance, and it was recorded as a real PR. Your June sessions have been put back on the same footing, so the history now reads honestly — around 5 to 6 reps since June — and the Pull-Up and Hanging Leg Raise records point at the sessions you actually earned them in (2026-06-21 and 2026-06-23).",
    ],
  },
  {
    version: "1.218.1",
    date: "2026-07-27",
    changes: [
      "Your lifetime totals now count only workouts you actually finished. Sessions you started and walked away from were being counted toward your total volume and sets — about a quarter of the displayed figure — while the workout count excluded them, so the three numbers disagreed with each other.",
      "Fourteen real workouts from May and June that were missing a completion mark have been marked finished from their own last logged set, so tightening this up did not quietly delete them.",
    ],
  },
  {
    version: "1.218.0",
    date: "2026-07-27",
    changes: [
      "Your running plan now remembers your fitness level from the day you set it up, so future runs can be measured against where you actually started.",
      "Added occasional \"push\" sessions — roughly every 5th run, the app asks you to beat your best outdoor distance from this block instead of just repeating the usual target, with a small, achievable stretch goal.",
      "A push session only ever compares against outdoor runs with GPS, so a treadmill session never sets an unfair (or unfairly easy) bar for your next outdoor run.",
    ],
  },
  {
    version: "1.217.1",
    date: "2026-07-27",
    changes: [
      "Fixed the long-standing \u201cmy sleep score doesn\u2019t match how I slept\u201d problem: a nap taken after waking was being scored as though it were the night. A 20-minute nap once produced a Sleep Score of 5 against a 7.86-hour night at 90% efficiency. The app now works out which sleep was the night by when it happened, so a nap can never stand in for it.",
      "A night broken by a wake-up is now treated as one night instead of two. The sleep adds up, the time you spent awake in the middle counts against your efficiency, and the wake-up counts as an awakening \u2014 rather than the second half being scored on its own as a short night.",
      "Naps are also kept out of your resting heart rate and HRV for the day. A 45-minute doze was overwriting the night\u2019s real figures, which shifted every heart-rate zone boundary and put a false spike in the HRV and resting-HR charts.",
      "Readiness and the illness check read the same corrected night, so they no longer react to a nap.",
    ],
  },
  {
    version: "1.217.0",
    date: "2026-07-27",
    changes: [
      "Added a new running plan option: instead of your sessions growing longer each week, you can now keep the same time budget (20/30/45/60 min) and let the app ask you to cover a little more ground in it week over week.",
      "Fixed a bug where every running plan's week-over-week growth was silently stuck at week one, forever — so runs never actually got longer or further no matter how long you'd been on the plan.",
      "Fixed a bug where the running plan always reasoned about a generic placeholder goal instead of the goal you actually picked when setting it up.",
      "Fixed the \"Start run\" button on the Running screen, which was landing you on the activity screen with no run type selected instead of dropping you straight into a run.",
      "Finishing a run now marks today's running-plan card as done, instead of leaving it showing as still pending after you've already logged the run.",
    ],
  },
  {
    version: "1.216.1",
    date: "2026-07-27",
    changes: [
      "The cadence calibration screen now syncs the ring automatically when you stop a capture, and only counts ring readings that actually fall inside the walk you just did. Previously it depended on when the ring happened to sync on its own — a 150 steps/min test was synced 16 seconds in, so almost every ring reading it reported came from before the test started.",
      "Capture exports now say how much of the walk the ring actually covered, so a partly-seen capture can't be read as a complete one.",
    ],
  },
  {
    version: "1.216.0",
    date: "2026-07-27",
    changes: [
      "The Cardiovascular screen now has a Trends card: weekly heart-rate zone minutes, a pace-vs-heart-rate efficiency curve for your runs, and a cadence trend — pick which one to view with three tabs.",
    ],
  },
  {
    version: "1.215.0",
    date: "2026-07-27",
    changes: [
      "Your Sleep Score now looks at how your body actually behaved overnight, not just how long and how soundly you slept. It compares your overnight heart-rate variability and your average heart rate against your own normal, so a night that looks fine on paper but left you wrecked no longer scores like a good one. The night of 25 July \u2014 seven hours, 94% efficiency, but your lowest HRV on record and ten beats above your usual \u2014 used to score 80. It now scores 71.",
      "The Sleep Score also notices when you go to bed later than usual or wake earlier than usual, which a duration-only view hides. Going to bed early or sleeping in is not counted against you.",
      "Every screen now agrees on the same Sleep Score for the same night. The weekly digest, sleep trend, Body Battery and the Health screen previously each worked it out slightly differently, so one night could show two different numbers depending on where you looked.",
      "Naps and short rest periods no longer skew the personal baselines your sleep is compared against \u2014 only full nights count toward them.",
      "A genuinely excellent night can still score 100.",
    ],
  },
  {
    version: "1.214.1",
    date: "2026-07-27",
    changes: [
      "Cadence from the Oura ring is switched off for now. On-device testing showed it reporting the same figure for two walks whose real cadence differed by nearly double, so it isn\u2019t actually measuring your step rate. Cadence now comes from the chest strap only; the ring\u2019s raw readings are still visible in the admin calibration screen while the cause is worked out.",
      "Cadence now handles slow walking properly. Anything under about 84 steps/min was being treated as \u201cnot walking\u201d and thrown away, so a genuine slow walk recorded nothing at all.",
      "A saved activity\u2019s cadence is no longer skewed by the occasional bad reading. One misread window on a 64 steps/min walk was pulling the average up by 10; it now sits within 1 of the real figure.",
      "The cadence calibration screen only looks at readings from the walk you just did. The ring sends its whole backlog when it syncs, so a 3-minute test was being judged against 19 minutes of earlier, faster walking.",
    ],
  },
  {
    version: "1.214.0",
    date: "2026-07-27",
    changes: [
      "Activity detail now shows a hero heart-rate + pace chart you can drag a finger across — the route map's marker slides to show exactly where you were at that moment.",
      "Added a pace-per-km bar chart and your fastest 1km/5km efforts for GPS runs and walks — both were already being recorded but never shown anywhere.",
      "Added a time-in-zone donut next to the existing zone breakdown, and turned the splits list into a proper table.",
    ],
  },
  {
    version: "1.213.1",
    date: "2026-07-27",
    changes: [
      "Fixed cadence reporting a confident but wrong number for slower walking. The detector had a lower limit of 72 steps/min \u2014 above the 60 it was supposed to accept \u2014 so anything slower stuck to that limit and was reported as a real reading instead of admitting it had nothing. A real 102 steps/min walk came back as 71.4.",
      "Cadence now says nothing rather than guessing when the rhythm it finds sits at the very edge of what it searches, which is a sign the real rhythm is outside that range.",
      "The cadence calibration screen now records every reading the ring sends along with whether it thought you were walking, instead of only showing the most recent one \u2014 which was often a non-walking reading and made results look contradictory.",
      "The cadence calibration screen now separates \u201cthe ring sent no data\u201d from \u201cthe ring sent data but didn\u2019t think you were walking\u201d, shows how confident each strap reading is, and includes the raw sensor trace in its export so a bad reading can be diagnosed afterwards.",
    ],
  },
  {
    version: "1.213.0",
    date: "2026-07-27",
    changes: [
      "The Cardiovascular screen now asks how much time you have and suggests a run, walk or activity to fit it — always your choice, never a lock-in.",
      "When it suggests a run, it shows the same reason your running plan already knows about — like easing off after a heavy leg day — right there in the picker.",
    ],
  },
  {
    version: "1.212.1",
    date: "2026-07-27",
    changes: [
      "New Admin → Oura BLE → Comparison harness console: run a spot-check comparing the ring's own heart rate against the Polar H10 chest strap over a chosen window, per minute, flagging anything more than 5 bpm apart.",
    ],
  },
  {
    version: "1.212.0",
    date: "2026-07-27",
    changes: [
      "New Cardiovascular screen: shows this week's heart-rate zone targets — how many minutes you've done and how many are left in each zone — plus your resting, average and max heart rate and your step progress for today and the week.",
      "Gym sessions, runs, walks and any logged activity all count toward the same weekly zone totals — a heavy lifting session moves the same zone minutes a cardio session would.",
      "The workout screen now splits into your gym session and one Other Activity door leading to the new Cardiovascular screen, replacing the separate Run and Log Activity buttons.",
    ],
  },
  {
    version: "1.211.2",
    date: "2026-07-27",
    changes: [
      "Fixed cadence from the ring being able to jump around and skew a saved activity's average. The ring sends its data in hourly batches covering the whole preceding hour, and every reading in a batch was being treated as if it had just happened.",
      "The cadence calibration screen now shows how many gait windows the ring has actually sent, and has a \u201cSync ring\u201d button \u2014 the ring only sends automatically once an hour, so a short test would otherwise show nothing from it no matter how long you walked.",
    ],
  },
  {
    version: "1.211.1",
    date: "2026-07-27",
    changes: [
      "Fixed \"Activity detected\" falsely popping up during a workout (e.g. resting between deadlift sets) — passive walk/run detection is now suppressed for the whole time a workout is in progress, since any ring or phone motion during a session is training-related, not a real walk.",
    ],
  },
  {
    version: "1.211.0",
    date: "2026-07-27",
    changes: [
      "Cadence (steps per minute) is now measured during walks, runs, hikes and treadmill sessions \u2014 shown live while you move, and saved with the activity along with a graph of how it changed.",
      "Two sensors measure it independently: the Oura ring's own stride signal, and the Polar H10 chest strap's accelerometer. The strap leads when connected because it updates every second; the ring covers everything else. Each saved activity records which one measured it.",
      "New Admin \u2192 Cadence calibration screen: compares both sensors side by side against a treadmill's displayed cadence, so their accuracy can be checked against something known.",
      "Cycling and swimming are deliberately excluded \u2014 they have no step rate, and pedal cadence would otherwise be reported as a confident but meaningless number.",
    ],
  },
  {
    version: "1.210.1",
    date: "2026-07-26",
    changes: [
      "Fixed: changing \"Score Card Style\" (More \u2192 Home Widgets) now updates the home score circles immediately, instead of only after fully closing and reopening the app.",
    ],
  },
  {
    version: "1.210.0",
    date: "2026-07-26",
    changes: [
      "New Admin \u2192 Day Review tab: pick any day and see everything that fed each score \u2014 Sleep, Readiness, Activity and Heart Rate \u2014 in one place. For each pillar it shows the raw measurements, every contributor's sub-score, how much weight it actually carried and how many points it put into the final number, plus what was missing and why. Built for working out why a score didn't match how the day actually felt.",
      "Each pillar also shows the score that was saved at the time next to a fresh recompute, and flags them when they disagree.",
      "A \"Copy JSON\" button copies the whole day's breakdown \u2014 including the model's own weights and curves \u2014 for reviewing score tuning.",
      "Day Review can also return a date range (up to 31 days) in one go, so score calibration can be judged across a stretch of days rather than one at a time.",
    ],
  },
  {
    version: "1.209.0",
    date: "2026-07-26",
    changes: [
      "New look for the four home score circles: a plain ring outline, sized up a bit, with each card's icon coloured to match its section (Heart Rate red, Sleep purple, etc) instead of plain white — no more coloured arc or dot.",
      "New \"Score Card Style\" setting (More → Home Widgets) lets you pick between five ring looks for the home score circles — Default, Open ring, Perforated, Accent ring (how it looked before this update), or Halo (a soft glow instead of a ring).",
    ],
  },
  {
    version: "1.208.7",
    date: "2026-07-26",
    changes: [
      "Fixed \"Restore from cloud\" (More → profile) showing a misleading \"Restored 0 records\" success message when the restore actually failed to connect — it now shows a clear error and tells you to try again instead.",
    ],
  },
  {
    version: "1.208.6",
    date: "2026-07-23",
    changes: [
      "Stopped the AI workout prescription being generated 2–3 times when you open a workout (the biggest source of wasted AI calls, spotted via the new Admin → AI Usage panel) — repeated requests within a short window now reuse the in-progress or just-made result instead of re-running the model. No change to what you see; it just stops burning duplicate calls.",
      "Fixed the empty \"Calls over time\" chart in the Admin → AI Usage panel (the bars were collapsing to zero height and rendering blank).",
    ],
  },
  {
    version: "1.208.5",
    date: "2026-07-23",
    changes: [
      "Fixed guided-walk and manual activity saves failing to sync to the server (\"invalid activity_logs payload\", visible under More → profile as a failed-sync item) — an activity with no GPS/distance/heart-rate data was sending empty fields in a format the server rejected outright. Existing failed items can now be retried successfully.",
    ],
  },
  {
    version: "1.208.4",
    date: "2026-07-23",
    changes: [
      "Fixed the follow-up \"Sync failed\" error some devices hit right after the previous fix — the sync transaction now uses the app's real begin/commit database calls instead of plain SQL text, which is the correct and more reliable way to do it.",
    ],
  },
  {
    version: "1.208.3",
    date: "2026-07-23",
    changes: [
      "Fixed \"Sync failed\" on devices whose local database was set up a while back — it was missing some newer health-summary columns and needed a one-time repair, which now happens automatically the next time the app opens.",
    ],
  },
  {
    version: "1.208.2",
    date: "2026-07-23",
    changes: [
      "The guided interval walk's summary now shows a time-in-zone breakdown and Session Load for the walk you just finished, the same view your other logged activities already have.",
    ],
  },
  {
    version: "1.208.1",
    date: "2026-07-23",
    changes: [
      "Fixed the guided interval walk's heart-rate zone targets: they were using a generic fallback profile (190bpm max, 60bpm resting) instead of your real data, making the \"fast\" target unreachable without jogging. Targets now use your actual observed heart-rate history.",
      "Fixed the guided walk's preset buttons (Standard/Quick) giving no visual feedback when tapped — they now highlight the active preset and give a tap response, so it's clear the selection registered.",
      "Added a confirm-before-exit prompt to the guided walk (End walk button, switching tabs mid-walk, and the hardware back button) so you can't accidentally lose an in-progress walk.",
    ],
  },
  {
    version: "1.208.0",
    date: "2026-07-23",
    changes: [
      "Fixed false \"Activity detected\" notifications firing during stationary training (e.g. a garage lifting session): walk/run confirmation now comes from your ring's real stride cadence instead of GPS speed, the same way Garmin and Oura's own detection works. GPS still records your route, but no longer decides whether a walk actually started — a sustained ~90-second cadence signature does, and the saved activity's start time is backdated to when you actually started moving, not when the app confirmed it.",
    ],
  },
  {
    version: "1.207.0",
    date: "2026-07-23",
    changes: [
      "The home score circles have a new look: a thin ring plus a bold coloured accent arc in each card's own colour (blue for Readiness, red for Heart Rate, indigo for Sleep, orange for Activity) — no more fill-style progress ring, since that didn't make sense for a heart-rate reading.",
      "Added \"active minutes\" to the Activity score: time spent with your heart rate elevated today, and how many hours had at least some movement — both now show as real gauges on the Activity detail screen with \"how to improve it\" guidance, and feed into your Activity score.",
    ],
  },
  {
    version: "1.206.1",
    date: "2026-07-23",
    changes: [
      "Auto walk/run detection no longer pops \"Activity detected · Recording your walk or run\" while you're training in one spot. The alert now waits until you've actually covered some ground (~200 m over ~90 s) instead of firing on the first GPS reading, so indoor GPS drift during a stationary session stops triggering it. What counts as a saved walk is unchanged.",
    ],
  },
  {
    version: "1.206.0",
    date: "2026-07-23",
    changes: [
      "Redesigned the four home score circles: bolder progress rings (the arc fills to match your score) with the number and icon front and centre, and dropped the small text label under each — just a coloured dot now, so the cards read cleaner at a glance.",
      "The Activity detail screen is now as thorough as Readiness and Sleep: real contributor breakdowns for your training frequency and volume (with the same tap-to-expand \"how to improve it\" guidance), plus goal gauges for steps, active energy, weekly sessions and weekly volume.",
      "Fixed the Activity AI insight, which was incorrectly saying your activity data was \"missing\" even with a real score showing — it now reads your actual steps, active energy and training data.",
    ],
  },
  {
    version: "1.205.0",
    date: "2026-07-23",
    changes: [
      "The HR Recovery Profile card now shows a month-over-month trend per intensity band, so you can see whether your cardio recovery is getting faster over time. The AI coach can also see this now — ask it things like \"is my recovery from hard efforts improving\" or \"how does my recovery at 150bpm compare to 180bpm\" and it'll pull real numbers across all your lifting and workouts.",
    ],
  },
  {
    version: "1.204.0",
    date: "2026-07-23",
    changes: [
      "Redesigned the four home score cards (Readiness / Heart Rate / Sleep / Activity) as clean full-width circles — white number and icon, with a small colour dot + label showing how you're tracking. Calmer and easier to read at a glance.",
      "The Heart Rate card now shows your average resting heart rate with a low/steady/elevated read against your own baseline, instead of the last raw reading (which could misleadingly show a resting pulse as \"high\").",
      "Recalibrated the Sleep score so a genuinely excellent night can reach the high-90s/100 (it used to cap out around the low 90s no matter how good the night was), and it now factors in your overnight HRV.",
      "Recalibrated the Readiness score so a great day can actually reach 100 — a well-rested, recovered day with a good morning check-in now scores at the top, and your mood/energy check-in counts toward it.",
      "Reworked the Activity score to measure real daily goals (steps, active energy, and your recent training) instead of just comparing you to your own recent average, so 100 means a genuinely good day. Doing too much now eases the score back rather than always rewarding more.",
    ],
  },
  {
    version: "1.203.2",
    date: "2026-07-23",
    changes: [
      "Fixed a bug where a failed Sync would report a confusing \"no current transaction\" error that hid the real cause; sync errors now name the specific step that failed so problems can be pinned down and fixed.",
    ],
  },
  {
    version: "1.203.1",
    date: "2026-07-22",
    changes: [
      "Fixed the ring's step count reading 0: the step model was being fed its gait features in the wrong column order, so it saw no walking and returned zero steps even on a clear walk. Steps from the ring now compute correctly again.",
    ],
  },
  {
    version: "1.203.0",
    date: "2026-07-23",
    changes: [
      "The HR Recovery Profile card now also includes recovery from completed workouts (e.g. runs), not just between-set rests — a band that mixes lifting and workout recovery is now labelled \"Mixed\" so you can tell when a number combines different kinds of effort.",
    ],
  },
  {
    version: "1.202.0",
    date: "2026-07-23",
    changes: [
      "New \"HR Recovery Profile\" card on Health → Body → Heart & recovery: shows how fast your heart rate settles grouped by how hard you were working (e.g. \"from 150 bpm you shed ~34 bpm/min\"), instead of only comparing sets of the same exercise. This is an intensity-normalised, cross-workout view of cardio fitness — currently built from between-set rests, with running and interval recovery to follow.",
    ],
  },
  {
    version: "1.201.3",
    date: "2026-07-23",
    changes: [
      "Sync and Restore now show the actual error if they fail, instead of a generic \"try again\" — so a stuck sync can be diagnosed rather than silently retried.",
    ],
  },
  {
    version: "1.201.2",
    date: "2026-07-23",
    changes: [
      "The exercise \"Heart & Recovery\" card now shows the full recovery curve — how much your heart rate has dropped at 30s, 1min, 90s and 2min into your rest — not just the 60-second figure. For heavier lifts the 2-minute mark is where recovery really shows.",
    ],
  },
  {
    version: "1.201.1",
    date: "2026-07-23",
    changes: [
      "The Main / Secondary / Accessory exercise tags are now solid coloured pills with white text, so they're easy to read against the workout background instead of the faint tinted labels before.",
    ],
  },
  {
    version: "1.201.0",
    date: "2026-07-23",
    changes: [
      "Morning check-in: removed the \"Resting soreness\" scale — it overlapped with Recovery. Recovery covers how you feel; per-muscle soreness is still logged separately.",
      "The \"body temperature elevated\" deload/rest suggestion now only fires once there are ~30 nights of temperature history, so an unsettled baseline can't trigger a false alarm.",
      "Clearer wording on the pre-workout check-in: it lightens loads on sore muscles and can flag a deload or rest day — it tunes today's session, it doesn't rewrite your whole plan.",
      "The \"vs recent\" ranges for heart rate and sleep now show green/amber/red zones so you can see at a glance which end is healthy (e.g. lower resting HR is better, higher HRV is better).",
      "The energy-budget card no longer silently disappears when your profile is missing height/age/sex — it shows a prompt that links straight to your profile to fill them in.",
      "Moved the 24-hour heart-rate graph out of the Oura-ring section into the Heart & Recovery section, so all your heart data lives in one place.",
      "Fixed the oversized session dots on the Workout screen — a global tap-target rule was blowing them up into big circles; they're now the small indicators they were meant to be.",
    ],
  },
  {
    version: "1.200.2",
    date: "2026-07-22",
    changes: [
      "Made the exercise \"Heart & Recovery\" card easier to read: the rest-recovery number now shows a clear ↓/↑ arrow (↓ = your heart rate fell during rest = recovering; ↑ = still climbing) instead of a confusing double-minus, with a one-line legend and plainer labels (\"HR settled in 60s rest\", \"Recovered by next set\").",
    ],
  },
  {
    version: "1.200.1",
    date: "2026-07-22",
    changes: [
      "You can now reach the new \"Heart & Recovery\" trends: on the Health → Training calendar, tap a day you trained, then tap an exercise — its history sheet now opens with the peak-HR and rest-recovery charts. Previously the card existed but there was no way to get to it.",
    ],
  },
  {
    version: "1.200.0",
    date: "2026-07-22",
    changes: [
      "New \"Restore from cloud\" button under More → your profile. If you wipe the app or set it up on a new phone, this rebuilds your full history from the server — your entire sleep, readiness and daily record, not just the last few months — and now brings sleep back with its HRV, resting heart rate and sleep stages intact instead of only the stage hours.",
    ],
  },
  {
    version: "1.199.1",
    date: "2026-07-22",
    changes: [
      "The Main / Secondary / Accessory tag on each exercise is now colour-coded (Main = green, Secondary = blue, Accessory = purple) and sits on the right of the row, so you can read an exercise's role at a glance.",
      "Each health-factor explainer card now shows a golden-zone gauge — the healthy zone in green with a marker for where you currently sit — instead of a plain fill bar, so it reads as \"aim for the green zone\" rather than \"fill it up\". Metrics with a sweet spot in the middle (like body temperature, where both a rise and a drop are worse) show the ideal zone in the centre with high and low on either side.",
      "Another fix for the AI workout plan not appearing without reopening the app: the prescription card now refreshes itself repeatedly while a new plan is being generated, so it shows up as soon as it's ready.",
    ],
  },
  {
    version: "1.199.0",
    date: "2026-07-22",
    changes: [
      "Your heart rate during each set is now saved permanently: peak and average HR during the set, how many beats it drops during the rest that follows, and how long it takes to recover. Open an exercise from your history to see a new \"Heart & Recovery\" card trending peak HR and rest recovery over time, broken down by working weight (e.g. how much your HR drops after a 90% set vs a 70% set). This is a cardiovascular signal only — it reflects how fast your heart settles between sets, not muscular or nervous-system readiness.",
      "The AI coach can now see this per-set heart-rate data too — ask it things like \"which lift takes me longest to recover between sets?\" or \"has my bench heart rate come down at the same weight?\" and it can compare across exercises and tie it to your sleep and readiness.",
    ],
  },
  {
    version: "1.198.0",
    date: "2026-07-22",
    changes: [
      "Workout exercises now show their category (Main / Secondary / Accessory) and the training-intensity band the working weight falls in, so a bare percentage reads as a strength or hypertrophy load.",
      "The Home \"ease off / deload\" recommendation now has a \"Why this recommendation?\" panel that lists the actual signals behind it (body temperature, readiness, HRV/sleep trends, training days in a row, energy, soreness) and explains what Deload, Rest and Full each do.",
      "Every health-score factor (Readiness, Sleep, Activity, Heart Rate) now has a full explainer laid out below the bars — what it measures, what it's compared against, what your score means, and how to improve it. Tap a bar to jump to its detail.",
      "The workout's AI prescription card now refreshes in place the moment a new plan is generated, instead of needing you to close and reopen the app.",
      "New end-of-workout Time Summary: your setup (bar-load), set-work and rest time versus what the session was planned around, per exercise, with a rest-budget headline — and the rest after your final set is now counted instead of being lost.",
    ],
  },
  {
    version: "1.197.1",
    date: "2026-07-21",
    changes: [
      "The Health detail screens (Readiness, Sleep, Heart rate, Activity) no longer flash a loading spinner on the AI insight card each time you open them — it now paints the last insight instantly from cache. The Health screen also loads its time-in-zone chart lazily, so the tab opens faster, and the Trends chart no longer shows a pulsing placeholder over data it already has.",
    ],
  },
  {
    version: "1.197.0",
    date: "2026-07-21",
    changes: [
      "Added an AI Usage panel in Admin: every AI call (coaching insights, digests, chat, prescriptions, nutrition scans, …) is now logged with its token count, latency and a privacy-safe fingerprint, so you can see how many AI calls happen, from which features, how much they cost, and spot the same call being made twice in a row. No prompt text or health data is stored — metadata only.",
    ],
  },
  {
    version: "1.196.0",
    date: "2026-07-21",
    changes: [
      "Your daily step count now comes from Oura's own step-counting model instead of the old estimate that over-counted (e.g. ~16,800 when your phone said ~10,500). New days use the accurate model straight away; older days keep their existing number for now.",
    ],
  },
  {
    version: "1.195.5",
    date: "2026-07-22",
    changes: [
      "Fixed the recurring \"Sync failed\" message and cards failing to load: the ring-data ingest now saves instantly and does its heavy processing (including the on-device sleep model) fully in the background, so it can't stall your workout/food/mood sync or the Home and Health screens.",
      "Restored the sleep hypnogram (the coloured sleep-stage ribbon) on recent nights — it had disappeared because the same overloaded ingest wasn't finishing the sleep-stage calculation.",
      "Health screen now loads its cards in bounded batches instead of firing everything at the server at once, which was overwhelming the database connection pool.",
    ],
  },
  {
    version: "1.195.4",
    date: "2026-07-21",
    changes: [
      "Fixed cards on Home and Health (Progress summary, Training Load, Body Battery, workout data) sometimes failing to load — especially just after an update — with a \"Sync failed\" message. The server now warms up its database check at startup instead of on the first request, and the Body Battery screen no longer waits on background bookkeeping before responding, so those pages load reliably again.",
    ],
  },
  {
    version: "1.195.3",
    date: "2026-07-21",
    changes: [
      "Your sleep score now reflects last night's actual sleep instead of the frozen Oura Cloud number — a great 7h45m / 90%-efficiency night no longer reads as a 31.",
      "The Muscle Status body map (muscle recovery + injuries) now sits at the top of the Body tab instead of buried at the bottom.",
      "The Run and Log Activity buttons on the Workout screen now have a visible border so they don't disappear into the dark background.",
    ],
  },
  {
    version: "1.195.2",
    date: "2026-07-21",
    changes: [
      "Swiping the Trends filter pills (and other horizontal strips) no longer drags the Body / Training / Progress tabs along with them — the strip scrolls on its own now.",
      "Body Battery's \"how it moves\" is now a compact recharge-vs-drain diagram with icons instead of a wall of text.",
      "Training Load shows your monotony as a visual meter (varied → monotonous) with the weekly-strain figure, instead of a bare number.",
      "Tidied the Heart & Recovery section so the resting-HR / HRV / SpO₂ tiles and their \"vs recent days\" ranges read as one connected panel.",
    ],
  },
  {
    version: "1.195.1",
    date: "2026-07-21",
    changes: [
      "Fixed the Workout screen failing to load for anyone with a running plan set up, and brought back the swipe-between-sessions card carousel you know — with quick Run and Log Activity buttons underneath.",
      "Fixed the back button on the Readiness / Heart / Sleep / Activity detail screens — the decorative header art was silently swallowing the tap.",
      "The Energy Budget card now appears as soon as your profile is set, even before you've logged any food today (it just shows your full budget still available).",
      "Sleep night detail no longer shows Oura's 0–100 sub-scores next to the stage hours — they're frozen since the ring re-key and read as contradictory (e.g. \"REM 0\" beside \"2.5 h\"). The hypnogram and real stage/metric figures remain.",
    ],
  },
  {
    version: "1.195.0",
    date: "2026-07-21",
    changes: [
      "The Energy Budget now counts all your movement — weights, runs, walks, cycling, swimming, any logged activity, plus your daily steps — added on top of a resting base, so an active day genuinely gives you more to eat. Each activity is estimated from established MET values (Compendium of Physical Activities) and your body profile, and the maths is de-duplicated so movement is never counted twice: the budget starts from your resting energy (not an inflated 'active' estimate that already assumes exercise), steps below a normal daily baseline aren't counted, and the steps taken during a logged walk or run are removed from your step total so they're not counted on top of the activity itself.",
    ],
  },
  {
    version: "1.194.0",
    date: "2026-07-21",
    changes: [
      "The Energy Budget now counts your strength workouts, not just cardio — a completed gym session adds its estimated energy burn back to your daily budget (e.g. a 55-minute session ≈ 290 kcal), so a training day gives you more to eat.",
    ],
  },
  {
    version: "1.193.0",
    date: "2026-07-21",
    changes: [
      "The Workout screen is redesigned into three cards instead of one full-height swipe carousel: a Workout card (pick any session from a compact chip row, see its muscle map and recovery, and start it), a Run card (your running goal and next prescribed run, tapping through to the running plan), and a small Log Activity card for walks, sports and other cardio — so everything you can start is visible at a glance and there's room for runs and activities alongside your sessions.",
    ],
  },
  {
    version: "1.192.0",
    date: "2026-07-21",
    changes: [
      "The back button on the Readiness / Heart / Sleep / Activity detail screens now sits in a clearly-visible tappable chip, so it's obvious and easy to hit over any header art in both light and dark themes.",
      "\"Measure HR now\" is now its own card in Heart & Recovery, no longer tucked inside the Oura Ring section — so it's available whether your live heart rate comes from the ring or a chest strap.",
      "Resting HR, HRV and SpO₂ now show a scale marking where today's reading sits against your recent days, so it's clear what's normal for you.",
      "Body Battery now always explains how it moves — it opens at your Readiness/Sleep score, recharges as you rest, and drains as you train or your heart rate and stress climb.",
      "The Oura Ring battery now shows your live level from the direct-Bluetooth connection when available, instead of always reading \"Not live\" from the frozen cloud value.",
    ],
  },
  {
    version: "1.191.0",
    date: "2026-07-21",
    changes: [
      "Tapping into an individual sleep night now shows the full picture — efficiency, overnight HRV, lowest heart rate and breathing rate (which the card already showed but the detail view dropped) — plus a scale for each metric showing where that night sits against your recent nights.",
      "The Activity screen now explains what drives your score: Movement (steps + active calories, ~60%) vs Training (your logged gym volume, up to ~40%), so it's clear that workouts do count and by how much.",
      "The Health tab now has an Energy Budget card — your daily calorie goal (or maintenance) counting down as you eat and back up as you burn, with the remaining amount and your projected weekly weight change at today's pace.",
      "Body weight now shows your last-known reading (with the date it was logged) instead of a blank dash when you haven't weighed in within the last 7 days.",
    ],
  },
  {
    version: "1.190.1",
    date: "2026-07-21",
    changes: [
      "The Training Load (ACWR) and Sleep vs Performance cards on the Body tab are now collapsed by default — showing just the headline number/insight — and expand on tap for the full detail, so they no longer each take up a whole screen.",
      "Sleep vs Performance now shows its sleep-duration buckets as a small bar chart (up = lifts above baseline, down = below) instead of plain numbers, so the pattern is visible at a glance.",
    ],
  },
  {
    version: "1.190.0",
    date: "2026-07-21",
    changes: [
      "The Body tab now opens with a muscle map showing which muscles you've worked this week (brighter = more volume) plus your live recovery strip — the at-a-glance headline for the screen.",
      "The Training tab's weekly load chart and your Sessions / Sets / Volume / Avg-Duration stats are now one combined card instead of two separate blocks, so the week reads as a single unit.",
    ],
  },
  {
    version: "1.189.1",
    date: "2026-07-21",
    changes: [
      "Quick-logging a saved meal now goes into the meal (breakfast, lunch, etc.) you opened, instead of whichever meal matches the current time of day — so adding a breakfast at lunchtime lands in breakfast.",
      "Average session duration on the Training tab now reflects your real workout length (start to finish), instead of only the gap between your first and last logged set — which badly understated a session logged in bursts (a true 55-minute session was reading as ~28 minutes).",
      "The Progress tab now leads with Strength Trend and Trends — the two most useful cards — instead of burying them at the bottom.",
      "The Trends card no longer jumps in height as you flick between its views; the chart area is a fixed size so the card stays put while you scroll.",
      "The More tab paints instantly on repeat visits — season badges and program info are now served from cache rather than flashing empty until they load.",
    ],
  },
  {
    version: "1.189.0",
    date: "2026-07-21",
    changes: [
      "The Readiness screen now shows how your score is built, not just the number. A new breakdown explains what drives it — either the Oura base with its training-load and body-temperature adjustments, or (when the ring's cloud score isn't available) the factors your composite score is weighted from. Contributors are now a proper labelled graph, sorted weakest-first with a neutral-50 reference line, and the score carries a \"vs your 14-day average\" chip so you can see at a glance whether today is up or down.",
    ],
  },
  {
    version: "1.188.1",
    date: "2026-07-21",
    changes: [
      "Fixed the occasional \"Sync failed — will retry automatically\" message on the home screen. A background Oura ring sync was doing heavy processing while it saved each batch of ring data, which could tie up the server's database connections long enough that your own workout/food/mood sync couldn't get through. Ring data is now saved instantly and the heavy processing runs separately, so it no longer blocks — or stalls — the rest of the app.",
    ],
  },
  {
    version: "1.188.0",
    date: "2026-07-21",
    changes: [
      "Saved meals now work fully offline — you can create, edit and delete a saved meal with no signal, and it appears in your list instantly and syncs when you're back online. (Adding a brand-new food from scratch still needs a connection; picking foods you've logged before works offline.)",
    ],
  },
  {
    version: "1.187.0",
    date: "2026-07-21",
    changes: [
      "Searching your food library now works offline — typing a food name matches your previously-logged foods straight from the device, so you can re-log a usual food at the gym with no signal. The same applies to the ingredient search when building a saved meal and the \"recently logged here\" quick-pick.",
    ],
  },
  {
    version: "1.186.0",
    date: "2026-07-21",
    changes: [
      "Exercise history now marks deload (recovery) weeks with a small amber \"Deload\" tag on each session row, so a lighter week's numbers are no longer mistaken for a bad session.",
    ],
  },
  {
    version: "1.185.4",
    date: "2026-07-21",
    changes: [
      "Fixed sleep nights that started far too early (e.g. a 5:53 pm bedtime reading ~13 h asleep) when the ring recorded a short burst of activity in the early evening, hours before you actually went to bed. The night is now anchored to your real, continuous sleep period and ignores a brief unrelated evening burst — so bedtime and total time asleep are correct. Nights genuinely split by a long mid-sleep wake are still kept whole.",
    ],
  },
  {
    version: "1.185.3",
    date: "2026-07-20",
    changes: [
      "Your next AI workout is now built the moment you finish a session, instead of when you next open it — so a session you've just trained gets its updated plan (and its 'Auto' status) queued right away rather than sitting blank until you reopen it. The old approach relied on an internal request that sometimes silently never ran; the new one builds it in-process, so it's reliable and also works for workouts completed offline once they sync.",
    ],
  },
  {
    version: "1.185.2",
    date: "2026-07-20",
    changes: [
      "Fixed the app occasionally reopening zoomed in after you minimized it — an accidental pinch or double-tap (easy to trigger during the app-switch gesture) could zoom the view and leave it stuck until a full relaunch. Zoom is now locked to the normal scale so it can't happen.",
    ],
  },
  {
    version: "1.185.1",
    date: "2026-07-20",
    changes: [
      "Opening a workout no longer flashes — the exercise list used to appear, get replaced by a full-screen 'Preparing your AI workout' screen, then swap back to the list. Now the list stays put the whole time; while a fresh AI prescription is being built the heading simply reads 'Preparing your AI workout…' and the Start button waits, then your numbers update in place.",
    ],
  },
  {
    version: "1.185.0",
    date: "2026-07-20",
    changes: [
      "Your prescribed run now gets a warm, one-line coach's explanation of why today's run is what it is (it falls back to the plain reasoning if the AI is unavailable).",
      "The AI workout prescription card now shows a per-muscle weekly volume breakdown (sets/week), so you can see at a glance how the session spreads training load across muscle groups.",
    ],
  },
  {
    version: "1.184.4",
    date: "2026-07-20",
    changes: [
      "Smoothed out first paint on the Friends leaderboard, friend feed, achievements card and Heart Rate page — on a repeat visit they now show your last-known data instantly instead of flashing an empty/loading state for a moment.",
    ],
  },
  {
    version: "1.184.3",
    date: "2026-07-20",
    changes: [
      "Confirming an early deload week now actually lightens your prescribed sets — it switches your working weights and reps to your program's deload style for the week, instead of only pausing PRs and showing a banner while keeping full load.",
    ],
  },
  {
    version: "1.184.2",
    date: "2026-07-20",
    changes: [
      "The friends leaderboard's Streak ranking now shows real training streaks instead of 0 for everyone — your best run of consecutive training weeks (weekly view) and best consecutive-day streak (all-time view), computed the same way as your own streak card.",
    ],
  },
  {
    version: "1.184.1",
    date: "2026-07-20",
    changes: [
      "Fixed a couple of stale-data glitches: logging food or a weight/steps entry now immediately refreshes your Profile achievements (previously it could lag by up to 30 minutes), and a supplement you checked off is no longer shown as 'already taken' the next morning — the daily supplement status now resets correctly at your local midnight, even offline.",
    ],
  },
  {
    version: "1.184.0",
    date: "2026-07-20",
    changes: [
      "The running plan now lets you pick a goal — Get faster (5K/3K speed), Go further (distance), Heart health, or Recovery & resilience — and builds a different plan for each: speed adds VO₂max intervals and threshold work, distance grows an easy-run base, heart-health keeps you in Zone 2 to hit the 150 min/week guideline, and recovery is all easy aerobic to lower resting HR and speed heart-rate recovery. The Running screen now also shows your target minutes in each heart-rate zone for the week (with your easy/hard split), so you can see what the whole week should look like, not just today's run.",
    ],
  },
  {
    version: "1.183.0",
    date: "2026-07-20",
    changes: [
      "New \"Are you making progress?\" card on the Heart Rate page. It compares your recent resting HR, heart-rate recovery and overnight HRV against your own baseline and tells you plainly whether each is improving, holding steady or slipping — with the healthy ranges built in (e.g. HR recovery graded below-normal / normal / good / strong / excellent) and how often to re-check. Small day-to-day wobble is treated as steady so noise doesn't look like a trend.",
    ],
  },
  {
    version: "1.182.0",
    date: "2026-07-20",
    changes: [
      "New Heart-rate profile card on the Heart Rate page: your real max / average / min heart rate recorded over the last 90 days. The max is spike-proof — a single stray high reading (like a 205 from a motion glitch) can't set it; a level only counts as your max once you've genuinely reached it several times. It shows your recorded max next to the age-estimated max and tells you which one your effort zones are anchored to, so you know whether the app is using real data or an estimate yet.",
    ],
  },
  {
    version: "1.181.2",
    date: "2026-07-20",
    changes: [
      "Fixed a rare bug that could silently lose a batch of Oura ring history. When the ring's history was syncing and one upload failed while a later one succeeded, the sync position could skip past the failed span, permanently dropping up to a few hundred events. The sync now holds its position on any failure and re-pulls the whole span (duplicates are ignored), so nothing is lost. (Requires the app to be rebuilt/updated to take effect.)",
    ],
  },
  {
    version: "1.181.1",
    date: "2026-07-20",
    changes: [
      "Renaming a training session in your program no longer resets its phase progress. Phase progress is now tracked by the session's identity rather than its name, so you can rename \"Push\" to \"Chest Day\" (or fix a typo) and it keeps every session you'd already logged toward the current phase — the phase timeline, deload timing and cycle counts all stay put.",
    ],
  },
  {
    version: "1.181.0",
    date: "2026-07-20",
    changes: [
      "The warm-up / bar-load timer pill in the Android status bar now counts DOWN to its target instead of counting up: the whole-workout warm-up counts down from 10:00, and the pre-set bar-load / get-ready pill counts down from the equipment-appropriate prep time (barbell 4:00, machines/dumbbells 2:00, bodyweight 1:00) — matching the on-screen timer bars. When it reaches 0 it turns red and keeps ticking as a negative time (−0:15) so you can see how far over the target you are. (Requires the app to be rebuilt/updated to take effect.)",
    ],
  },
  {
    version: "1.180.1",
    date: "2026-07-20",
    changes: [
      "Fixed AI-prescribed secondary lifts occasionally being set harder than the main lift on strength- and power-focused programs. During a build (accumulation) block the main lift is deliberately kept submaximal to bank volume, but the recent 'never lighter than an accessory' floor was pushing secondaries up to a near-failure effort — above the main. Secondaries are now capped at the main's own effort for that block, so a secondary can match but never out-work the primary lift. Powerbuilding and hypertrophy programs (where the main already runs hard) are unchanged.",
    ],
  },
  {
    version: "1.180.0",
    date: "2026-07-20",
    changes: [
      "Your heart-rate chest strap now keeps tracking all day even with the screen off and the phone in your pocket — not just while the app is open. A background service holds the strap connection and records its beat-accurate HR (and heart-rate variability) continuously, so intermittent walks through the day are captured without you having to open anything. (Requires the latest app build installed on your phone.)",
    ],
  },
  {
    version: "1.179.0",
    date: "2026-07-20",
    changes: [
      "Slimmed the Morning Check-in from five questions to four: 'Wake mood' has been removed because it overlapped almost entirely with 'Motivation to train'. Recovery, Motivation, Sleep quality (feel) and Resting soreness remain — Sleep quality is kept deliberately so your own opinion can be compared against Oura's objective sleep score.",
      "Fixed 'Your week in review' showing nonsense on early days of the week — e.g. on a Monday it reported '0 sessions, a 100% decrease' because it was reviewing the brand-new week (a few hours old) against last week's full total. It now reviews the last completed week (Monday–Sunday) against the week before it, so the recap is always a fair, full-week comparison no matter which day you open it.",
    ],
  },
  {
    version: "1.178.1",
    date: "2026-07-20",
    changes: [
      "The running coach's recovery gate now actually protects you where it previously only looked like it did. Its 'hard leg day' check reads the real time since your last leg session (it was measuring to midnight tonight, so an evening leg day never counted the next morning); its 'short sleep' check now looks at last night specifically (it was using the week's best night, so it almost never fired); a monotonous week of same-every-day load now nudges a hard run easier; and it won't stack two hard running days back-to-back.",
      "Your weekly easy/hard running balance now counts only runs you actually completed — simply opening the running tab used to create a 'planned' run that counted as training and could push you toward a hard interval day before you'd run at all.",
      "Fixed per-exercise deloads reverting to full weight on custom (non-library) exercises the next day while the muscle was still sore — the next-day re-check now recognises a custom exercise's muscles the same way the original recommendation did.",
    ],
  },
  {
    version: "1.178.0",
    date: "2026-07-20",
    changes: [
      "Your workout heart-rate summary — average and peak BPM, best 1-minute recovery, and workout HRV — is now saved as a permanent record the first time you view a session recap. Previously these were recomputed from the raw beat-by-beat data every time, so they silently vanished once that data aged out (~6 months); old recaps kept a blank HR card. Now the numbers stick around even after the raw trace is cleaned up.",
      "Storage housekeeping: the beat-to-beat interval data from the chest strap is now trimmed after 90 days (it was growing without bound), and older workout HR data can be backfilled into the new permanent summaries so nothing is lost when the trim reaches it.",
    ],
  },
  {
    version: "1.177.0",
    date: "2026-07-20",
    changes: [
      "Your heart-rate chest strap now tracks all day, not just during a workout. Whenever it's worn and connected, its beat-accurate reading is used everywhere in the app in preference to the Oura ring — so intermittent walks and general wear get strap-quality HR without opening a workout first. This is careful not to drain the Oura ring: the ring's power-hungry live mode still only runs during a workout. (Currently active while the app is open; all-day background tracking with the screen off is a follow-up.)",
      "Added a notification when a walk or run is detected and starts recording, so you get a live 'activity detected' heads-up instead of only finding out afterwards. The existing GPS tracking notification was also reworded to clearly say it's recording your walk or run, rather than adding a second notification.",
    ],
  },
  {
    version: "1.176.1",
    date: "2026-07-20",
    changes: [
      "Fixed the AI prescription cutting an exercise down to a single working set to fit your time budget (this is what dropped Pull-Up to 1 set). Nothing is ever trimmed below 2 working sets now; if a session still won't fit the time budget at that floor, the card tells you rather than gutting an exercise.",
      "Fixed secondary compound lifts (e.g. Bent-Over Barbell Row) being prescribed too light — they could come out around RPE 6 (\"Light\") because only accessories had a minimum-effort target. Secondary compounds are now worked at least as hard as your accessories (~RPE 8), and capped just under your main lift for the session so they push you without out-loading the primary.",
    ],
  },
  {
    version: "1.176.0",
    date: "2026-07-19",
    changes: [
      "Every AI feature — the chat coach, the weekly digest, the health insight card, and the workout/run recommendations — now reads your live readiness score from the ring instead of the frozen Oura Cloud number that stopped updating in early July. The AI was quietly working off a stale reading; it now sees the same up-to-date readiness the rest of the app shows.",
      "The AI coach and weekly digest can now see your resilience trend and training-stress load, so their advice reflects how much you're recovering versus accumulating fatigue — not just last night's sleep.",
      "Fixed a gap where a one-off AI hiccup at the end of a workout could silently cost you your next auto-generated AI workout; the app now reliably retries until the recommendation is ready.",
    ],
  },
  {
    version: "1.175.1",
    date: "2026-07-19",
    changes: [
      "Freshness fixes across a few screens: the Running screen no longer shows yesterday's run as \"today's\" after midnight; the Time-in-Zone/Training Stress, body-battery, and heart-rate-profile numbers now refresh promptly after a workout, an activity, or a ring sync instead of lingering stale; and an activity you log offline no longer briefly vanishes from \"Activities This Week\" when the app syncs. The session-load number on the RPE trend is now labelled \"sRPE load\" so it isn't confused with the differently-scaled \"Session Load\" on the zone breakdown.",
      "Security and robustness hardening (no visible change): the profile-photo upload now streams and size-checks before buffering and only accepts JPEG/PNG/WebP; the Health Connect sync endpoint throttles bad-secret attempts; injury edits and chest-strap heart-rate uploads validate their input; and out-of-range heart-rate timestamps from a bad phone clock are dropped rather than polluting your data.",
    ],
  },
  {
    version: "1.175.0",
    date: "2026-07-19",
    changes: [
      "Made the Oura ring data pipeline scale: it used to re-process your entire ring history on every sync batch, which would have gradually slowed syncing to a crawl (and eventually stalled it) as history piled up. It now only re-derives the recent window each sync while keeping older days' results exactly as before, so morning syncs stay fast no matter how many months of data you've collected.",
      "The morning catch-up sync no longer re-runs the same heavy analysis dozens of times back-to-back — it's coalesced to run once the batch settles, so your overnight data appears faster. A sync that carries only activity data now updates your daily stats too (it was previously skipped).",
      "If the ring data roll-up ever fails, it now raises an alert instead of failing silently while health screens quietly go stale.",
    ],
  },
  {
    version: "1.174.0",
    date: "2026-07-19",
    changes: [
      "Your next AI workout is now generated the moment you finish a session and saved, so the next time you open that session it loads instantly — no \"Preparing your AI workout…\" wait at all. (Generation was already meant to happen at completion, but the request wasn't reliably reaching the server in production; the app now makes it directly from your device.)",
      "The AI prescription card shows more detail: the estimated session length (e.g. \"~35 min\") next to the confidence, a plain-English \"Why 60% confidence\" breakdown of exactly what's holding the score back (and that it rises as you log more sessions, morning check-ins, and sleep/HRV data), and any per-exercise load adjustment note (e.g. an easier or heavier set based on your recent RPE and 1RM trend).",
    ],
  },
  {
    version: "1.173.5",
    date: "2026-07-19",
    changes: [
      "Follow-up to the AI-workout-prescription fix: the recommended workout now appears on its own within a couple of seconds of opening a session, instead of getting stuck on \"Preparing your AI workout…\" until you closed and reopened the screen. The screen checks for the finished prescription with a fresh request each time now — previously the check was being served a cached \"still preparing\" answer for up to 30 seconds after the prescription was actually ready.",
    ],
  },
  {
    version: "1.173.4",
    date: "2026-07-19",
    changes: [
      "Fixed the AI chat mis-logging your body weight. Asking something like \"should I try 100 kg on deadlift?\" no longer silently records 100 kg as your body weight, and \"log my weight — I benched 100 kg, I'm 92 kg now\" now correctly saves 92, not the first number it sees. It only logs a weight when you actually state your current weight.",
      "Hardened the AI features: a malformed chart from the assistant can no longer crash the chat window (bad charts are skipped, and chart axis colours render correctly instead of black); the program builder now drops any exercise the AI invents that isn't in the exercise library (so muscle/volume tracking stays accurate); the program generator's instructions no longer contradict themselves on how many exercises to include; and speak-aloud (text-to-speech) falls back to the main AI key so it works without extra setup.",
    ],
  },
  {
    version: "1.173.3",
    date: "2026-07-19",
    changes: [
      "Polished the Running screen: its accent colours now actually show (they were silently rendering as unstyled), the first-ever visit shows a loading placeholder and a clear 'Couldn't load — Retry' if the plan fails to load instead of a blank page, and if creating a plan fails you now get an error toast instead of a button that quietly does nothing.",
      "Fixed a few light-theme legibility and tap-target issues: the chest-strap pairing error, trend-vs-last-week chips, and sleep-recovery labels are readable in light mode again; the 'Take deload week now' / 'Dismiss' and 'Use prior data' buttons are now proper, comfortably-sized tap targets; and the AI-periodization card uses the app's workout icons instead of raw emoji. Health trend sparklines no longer flash a loading shimmer when the data was already cached.",
    ],
  },
  {
    version: "1.173.2",
    date: "2026-07-19",
    changes: [
      "Fixed the 6-Minute Walk Test VO₂max reading far too low (~18 for a normal walk, roughly half of what your Oura ring reports). It was using a formula built for clinical/rehab patients. It now uses a formula validated on healthy adults (Burr 2011) that factors in your weight, sex, resting heart rate and age alongside the distance walked — so the estimate lands in a realistic range. If those profile details are missing it falls back to the old distance-only estimate. The 12-minute Cooper run was already correct and is unchanged.",
      "The Resting HR + Recovery test now guides you through its three phases — rest → hard effort → recover — with an on-screen prompt, a per-phase countdown, and a buzz at each transition, instead of a bare timer with no instructions. The guided recovery minute is what lets the '1-minute heart-rate recovery' reading capture properly.",
      "Fixed the buttons on the Fitness Baseline screens sitting too low (under the phone's gesture bar) — the Discard/Save and test screens now keep a proper clearance above the navigation bar.",
      "Fixed the AI chat (\"AI Analysis\") returning a raw \"Invalid input\" error instead of answering. The app sends today's date in slash format (YYYY/MM/DD) but the chat's input validator only accepted dashes, so every message was rejected before it reached the AI. The validator now accepts both formats.",
      "Fixed the AI workout prescription never generating — every session showed \"Preparing your AI workout…\" then fell back to the base program. The app now requests the AI prescription directly from your device rather than relying on a server-side background call that wasn't completing in production. The \"Refresh now\" button also retries generation properly.",
    ],
  },
  {
    version: "1.173.1",
    date: "2026-07-19",
    changes: [
      "Fixed a batch of workout-flow issues: Google Calendar workout events are titled with the session's name again (e.g. \"Push · TrainingAI\") instead of a raw internal ID; a workout logged offline and synced later now keeps its real date in your 1RM history and trends (it used to jump to the day it synced); and the \"New Personal Record!\" celebration on the per-exercise summary now only fires when you actually beat your all-time best, not just last session — no more phantom PRs on a recovery day.",
      "Reopening a session you already finished earlier today now shows a calm \"Done for today\" state instead of a green \"Complete Workout\" button that did nothing useful (it used to create an empty, broken completion). And a workout you started but abandoned days ago no longer lingers as a resumable \"Continue Workout\" with a multi-day timer — the app cleanly resets it on reopen (your logged sets are already saved).",
      "Deleting or editing an old workout no longer makes a months-old personal record show up in this week's digest as if it just happened.",
    ],
  },
  {
    version: "1.173.0",
    date: "2026-07-19",
    changes: [
      "Fixed the Time-in-Zone chart and the Training Stress score, both of which had silently shown nothing. A date-format mismatch meant the time-in-zone chart always came back empty and the training-stress score errored out on every load — both now work, and your training-stress score is saved each day so trends can build up.",
      "Made the daily time-in-zone chart self-correct: when late-arriving ring heart-rate fills in a past day, or your resting/max HR changes, the affected days now recompute instead of showing stale zone minutes forever. The zones also use one consistent profile across the whole chart.",
      "Fitness tests: the '1-minute heart-rate recovery' number now actually records (it was always blank before), measured from your peak effort. Ending a timed VO₂max test early no longer saves a wildly wrong VO₂max — it skips the score and tells you the test needs its full duration.",
      "Chest-strap heart rate: a single bad reading at strap-on (or a stray beat interval) no longer throws away the whole batch of ~40 samples — good readings are kept, only the bad ones are dropped.",
    ],
  },
  {
    version: "1.172.0",
    date: "2026-07-19",
    changes: [
      "Failures that used to happen silently now tell you about them. If a workout can't be saved to the server after repeated tries, you get a one-time alert and a red dot on the More tab (where you can retry or discard it) — instead of it vanishing with no warning. If the workout screen can't load, you now see a 'Couldn't load — Retry' screen instead of an endless loading spinner. And several health/social cards that used to just disappear (or show blanks) when a fetch failed now show a small 'Couldn't load — Retry' state, so a temporary glitch no longer looks like 'no data'.",
      "If the app's on-device storage ever fails to open, it now shows a clear 'Local storage unavailable — saving online only' banner and automatically routes your saves straight to the server, instead of silently dropping them behind a success message.",
      "Heart-rate chest-strap readings are no longer lost when a batch fails to upload on a flaky connection — they're kept and retried on the next upload.",
    ],
  },
  {
    version: "1.171.1",
    date: "2026-07-19",
    changes: [
      "Fixed a silent data-loss bug in food logging: when you logged a brand-new food (from a scan, a photo, a barcode, or typed in by hand — anything not picked from your existing library), the new food item never actually reached the server, so its log entry couldn't sync and was eventually dropped. It still showed on your phone, which is why it looked fine — but it was stranded on-device and missing from other devices and any cloud backup. New foods now sync correctly, and the app automatically re-sends any food logs that were previously stranded by this bug the next time it syncs.",
    ],
  },
  {
    version: "1.171.0",
    date: "2026-07-18",
    changes: [
      "Fixed the AI workout prescription failing to generate (\"couldn't generate\") after editing your program. The cause was your device holding an out-of-date copy of the program, so it asked the AI engine about a session that had been replaced — which correctly failed. Now: editing a program refreshes the on-device copy immediately; exercise identities are preserved on edit (so your AI strength baselines aren't reset every time you tweak the program); and if the app ever does open a stale session link, it re-syncs and asks you to reopen the session instead of silently loading the wrong one. Everything now keys off stable IDs, never session names.",
    ],
  },
  {
    version: "1.170.2",
    date: "2026-07-18",
    changes: [
      "Fixed: if you leave the app open past midnight, the workout screen now correctly rolls over to the new day — yesterday's logged-exercise ticks and the 'Complete Workout' button no longer linger until you restart the app.",
      "Workout completion now stamps the day consistently in your profile timezone everywhere (the calendar/streak update, the offline queue, and the saved log), so a set finished close to midnight lands on the right day even if your phone's clock is set to a different timezone.",
    ],
  },
  {
    version: "1.170.1",
    date: "2026-07-18",
    changes: [
      "Fixed: a value you logged by hand (like your weight) is no longer silently overwritten when a background sync from Health Connect or Oura arrives for the same day. Each health field now remembers where it came from and ranks sources (your manual entry beats the ring, which beats the cloud, which beats Health Connect), so a lower-priority source can only fill in a blank — never replace your data. Crucially this is per-field: logging a manual weight no longer freezes your ring's HRV or your step count for that day; those keep updating from their own source.",
    ],
  },
  {
    version: "1.170.0",
    date: "2026-07-18",
    changes: [
      "Accessory exercises now target a real, goal-appropriate effort instead of a fixed light band. Accessory load is derived from a per-goal target RPE (~8) — so a strength program's accessories sit heavier than a hypertrophy program's, and the same challenge is hit whether you're doing 8 reps or 15 (the weight floats to match). No more accessories stuck reading 'RPE 6 · Light'. Main and secondary compound lifts are unchanged.",
    ],
  },
  {
    version: "1.169.0",
    date: "2026-07-18",
    changes: [
      "New: on-device health anomaly alerts. When the app's own signals flag something — possible illness (skin temp / RHR / HRV drifting against your baseline), a high-stress day, or Low readiness — you now get a native notification the next time you open or resume the app, instead of it only living on a screen you have to check. One alert per type per day; readiness-low is suppressed when a more specific illness or stress alert fires. Toggle it under More → Preferences → Health Anomaly Alerts.",
    ],
  },
  {
    version: "1.168.0",
    date: "2026-07-18",
    changes: [
      "Improved sleep staging: added an LF/HF heart-rate-variability signal — a frequency-domain measure of autonomic balance that helps tell REM from deep sleep independently of the existing signals. On nights with dense enough heart-beat data it can lift REM detection closer to the Oura baseline; on sparse nights it stays neutral. Redecode a night to see it reflected.",
    ],
  },
  {
    version: "1.167.0",
    date: "2026-07-18",
    changes: [
      "New: a running coach — do a baseline, set a goal, and the app prescribes your next run (easy, long, tempo or intervals) with a target heart-rate zone, using the polarized 80/20 method. It is recovery-aware: after a heavy leg day or on a low-readiness morning it automatically dials the run back so you train when it actually helps.",
    ],
  },
  {
    version: "1.166.3",
    date: "2026-07-18",
    changes: [
      "New app icon: a green dumbbell, replacing the blank placeholder. The home-screen icon, the Android themed-icon (monochrome) cutout, and the Oura background-sync notification icon now all show the dumbbell. (The home-screen launcher icon updates after the next APK rebuild; the in-app/browser icon updates immediately.)",
    ],
  },
  {
    version: "1.166.2",
    date: "2026-07-18",
    changes: [
      "New Fitness Baselines: guided cardio tests you can run from a new Baselines screen — a 6-minute walk, a Cooper 12-minute run, and a resting-HR + 1-minute recovery check. Each captures your distance and live heart rate, estimates your VO₂max (or HR recovery), and saves the result so repeating a test later shows your progress. A \"Cardio Baselines\" card on the Health → Training tab shows your latest numbers.",
    ],
  },
  {
    version: "1.166.1",
    date: "2026-07-17",
    changes: [
      "Fixed: the Deload/Rest prompt could appear on a fresh day because it was reading yesterday's daytime-stress instead of today's — so a stressful day (or a busy rest day) wrongly suppressed the next day's workout. It now reads today's stress only.",
    ],
  },
  {
    version: "1.166.0",
    date: "2026-07-17",
    changes: [
      "The rest-timer status-bar pill is now colour-coded: it stays blue while counting down your rest, turns red once you go past your rest time (the overtime count-up), and shows green while you're warming up or getting ready. The pill now also appears during the whole-workout warm-up and the pre-set \"load the bar / get ready\" screen — counting up in green — instead of only during rest between sets. Requires reinstalling the app.",
    ],
  },
  {
    version: "1.165.2",
    date: "2026-07-17",
    changes: [
      "Fixed the new \"Preparing your AI workout\" screen so it no longer causes the AI generation to fail: while waiting, it was re-requesting a brand-new prescription every few seconds, firing a burst of AI calls that tripped the model's rate limit and made them all error out (which then showed the \"couldn't generate\" fallback). It now just checks whether the one in-progress generation has finished, and waits a little longer before falling back.",
    ],
  },
  {
    version: "1.165.1",
    date: "2026-07-17",
    changes: [
      "Activity route maps can now use running-friendly \"Outdoors\" map tiles (trails, contours) when a map key is configured — they fall back to standard OpenStreetMap tiles otherwise.",
    ],
  },
  {
    version: "1.165.0",
    date: "2026-07-17",
    changes: [
      "New: your heart-rate recovery is now trended. The Heart Rate detail page shows a 14-day sparkline of your post-set 60-second HR drop (HRR) — a rising line means your fitness is improving — alongside the resting-HR and HRV trends.",
    ],
  },
  {
    version: "1.164.0",
    date: "2026-07-17",
    changes: [
      "New: time-in-heart-rate-zone. Every workout and cardio activity now shows a Whoop-style zone breakdown with a \"Session Load\" number, and the Health tab has a day/week/month Time-in-Zone card so you can see how long you spend in each zone over time.",
    ],
  },
  {
    version: "1.163.0",
    date: "2026-07-17",
    changes: [
      "Your stress-resilience level is back — computed from your own sleep and recovery signals plus daytime stress, instead of the frozen Oura Cloud value. It appears on the Readiness detail screen once enough history has accrued (and shows a \"still building\" hint while it learns).",
    ],
  },
  {
    version: "1.162.0",
    date: "2026-07-17",
    changes: [
      "New: a daily Training Stress Score — your ring's movement (MET) over the day, weighted by your resting-HR fitness band and an estimated VO₂max, and scaled by your readiness — now appears next to the workout calorie estimate and on the Health training-load card. It only shows once your readiness baseline has learned enough to be trustworthy.",
    ],
  },
  {
    version: "1.161.3",
    date: "2026-07-17",
    changes: [
      "Health metrics now say what they measure: HRV cards are labelled with their window (overnight vs 7-day-vs-28-day baseline), the sleep card's \"RHR\" chip is now honestly \"Lowest HR\", the sleep score badge shows the same computed score as the Home chip (it was blank on every ring-BLE night), and the Overview readiness headline is the same blended score Home shows (hidden on low-data days, matching Home).",
    ],
  },
  {
    version: "1.161.2",
    date: "2026-07-17",
    changes: [
      "Health surfaces no longer present frozen pre-re-key Oura Cloud data as current: temperature deviation now comes from the ring's own nightly baseline (Cloud shown only as a marked pre-re-key fallback), VO₂ max and vascular age are back on the heart-rate page date-stamped 'as of' their last Cloud day, the SpO₂/HRV/resting-HR tiles show the reading's date when it isn't from today, the AI coach is told which values are frozen, and the stale stress/recovery/day-summary/bedtime/resilience passthroughs are gated or removed.",
    ],
  },
  {
    version: "1.161.1",
    date: "2026-07-17",
    changes: [
      "The AI coach now sees more of what your ring already measures when it plans a session: your skin-temperature deviation, sleep quality (not just hours), and SpO₂ all feed the prescription and the rest-day call, and the AI chat can answer SpO₂ questions. The weekly recap also reports your average nightly sleep score, and its 'avg sleep' line now correctly covers just this week.",
    ],
  },
  {
    version: "1.161.0",
    date: "2026-07-17",
    changes: [
      "Daytime stress now sticks around and gets used: the minute-by-minute stress your ring measures during the day is saved each day, so a stressful day nudges your next-session recommendation toward a deload, your readiness stress and recovery tiles reflect it, and the AI chat and weekly recap can talk about it. The expanded Body Battery card also shows an intraday stress strip with how long you spent stressed today.",
    ],
  },
  {
    version: "1.160.0",
    date: "2026-07-17",
    changes: [
      "The illness radar now reaches every decision layer: when your temperature, resting HR, HRV and breathing rate drift together against your baseline, the AI coach is told, the next-session recommendation deloads, an already-generated prescription automatically reduces load for the day (and restores itself when you recover), the chat and weekly digest can discuss it, and an advisory appears right on the Home screen at elevated/fever.",
    ],
  },
  {
    version: "1.159.0",
    date: "2026-07-17",
    changes: [
      "The illness radar now watches your breathing rate as a fourth biomarker — your nightly respiratory rate (which the ring already measures) gets its own personal baseline, and a sustained rise now counts toward the illness flag alongside skin temperature, resting heart rate and HRV. Fully backfilled from your existing ring history.",
    ],
  },
  {
    version: "1.158.1",
    date: "2026-07-17",
    changes: [
      "The 14-day Readiness and Sleep sparklines, the Body Battery morning anchor, and the Sleep contributor bars now run on the app's own daily scores computed from your ring — instead of the pre-July Oura Cloud data that stopped updating when the ring moved to direct Bluetooth. Sparklines fill in from today forward; the battery no longer starts every day at a flat 50.",
    ],
  },
  {
    version: "1.158.0",
    date: "2026-07-17",
    changes: [
      "New guided **interval walk** — a timed fast/slow walking workout (the classic 3-min-fast / 3-min-slow method, fully configurable) with live heart-rate effort zones telling you when to push or ease off, and audio/vibration cues that keep firing even with your phone in your pocket. Start it from Log Activity → Interval walk; it saves to your activity history with per-interval heart rates when you finish.",
    ],
  },
  {
    version: "1.157.1",
    date: "2026-07-17",
    changes: [
      "More reliable app loading right after an update — the app now always fetches the latest page when you open or reload it online, instead of sometimes showing a cached page from a previous version that could fail to load its resources. Offline still works: your last-loaded screens and the offline page are served as before.",
    ],
  },
  {
    version: "1.157.0",
    date: "2026-07-17",
    changes: [
      "Two new Trends on the Health tab: \"Fuelling vs strength\" shows how eating above or below your usual amount going into a session tracks with your lifts on the bar, and \"Volume vs soreness\" shows how the amount of work you do for a muscle tracks with that muscle being sore the next morning. Both need a bit of paired logging (food + workouts, or workouts + morning check-ins) before they light up.",
    ],
  },
  {
    version: "1.156.0",
    date: "2026-07-16",
    changes: [
      "When your AI-adjusted workout is still being generated (right after finishing a session or editing your program), the pre-workout screen now shows a \"Preparing your AI workout…\" state and waits for the real prescription to land, instead of briefly showing your base-program numbers that the AI is about to replace. It refreshes automatically the moment the new prescription is ready. If generation is slow or offline, after a short wait it falls back to your base program with a note so you're never blocked from training.",
    ],
  },
  {
    version: "1.155.0",
    date: "2026-07-16",
    changes: [
      "Rest-timer status-bar pill improvements: pressing home during a rest now shows the pill instead of the floating mini-window (the floating window still opens during a set), so the countdown lands in the status bar next to the clock. When rest hits 0:00 the pill no longer disappears — it flips to a red-style count-up showing how far into overtime you are, instead of vanishing and letting another app's chip take the slot. And the notification now has a \"Start set\" button so you can begin your next set straight from it without opening the app. Requires reinstalling the app.",
    ],
  },
  {
    version: "1.154.1",
    date: "2026-07-16",
    changes: [
      "The daytime-stress drain on Body Battery now uses Oura's own stress rule instead of a rough approximation — it maps your heart-rate-variability dip through Oura's stress/recovery curves (scaled to your personal night-time HRV baseline) into a −1…+1 level, so the amount your battery drains from stress is properly calibrated to you rather than a flat estimate.",
    ],
  },
  {
    version: "1.154.0",
    date: "2026-07-16",
    changes: [
      "Pair your Polar H10 (or any Bluetooth heart-rate strap) from More → Profile — while worn it becomes the heart-rate source during workouts, with beat-accurate readings through sets and rest, and the ring takes over automatically whenever the strap isn't connected or isn't on your chest.",
      "Workouts recorded with the strap now show a Workout HRV figure (rest-window rMSSD) on the done screen, computed from the strap's beat-to-beat intervals.",
    ],
  },
  {
    version: "1.153.1",
    date: "2026-07-16",
    changes: [
      "The Body Battery detail now shows how much of today's drain came from daytime stress, with a note when your stress is elevated right now — so you can see when it's stress, not just training, pulling your energy down. It only appears on days the ring captured enough daytime signal to measure it.",
    ],
  },
  {
    version: "1.153.0",
    date: "2026-07-16",
    changes: [
      "Body Battery now factors in daytime stress. Using Oura's dHRV model, the app estimates your daytime heart-rate variability from skin temperature, activity and heart rate; when it dips below your daytime norm — a sign of stress — your battery drains a little faster, even if your heart rate is low. On days the ring doesn't capture enough daytime signal, the battery behaves exactly as before.",
    ],
  },
  {
    version: "1.152.1",
    date: "2026-07-16",
    changes: [
      "The workout calorie estimate now lets you pick the activity type (walking, running, cycling, HIIT, etc.) right on the done screen — it defaults to strength training and recalculates instantly when you change it, using that activity's own effort values.",
    ],
  },
  {
    version: "1.152.0",
    date: "2026-07-16",
    changes: [
      "Your workout done screen now shows an estimated calorie burn for the session, using Oura's own energy model — its exact strength-training MET values and Schofield BMR formula, scaled by your age, weight, and how hard you rated the session. Tapping your session effort updates the estimate. It appears once your profile has a date of birth, sex, and a logged body weight.",
    ],
  },
  {
    version: "1.151.1",
    date: "2026-07-16",
    changes: [
      "Sleep staging now feeds the ring's blood-oxygen (SpO₂) signal into the neural model. It was silently missing before — the ring reports SpO₂ in a raw form the sleep pipeline wasn't reading — so the model scored your nights with that input blank. Staging is a touch more accurate as a result.",
    ],
  },
  {
    version: "1.151.0",
    date: "2026-07-16",
    changes: [
      "Your sleep stages are now scored by Oura's own neural sleep model, running on your ring's raw signals, instead of our heuristic estimator. In practice that means more accurate REM (the estimator tended to under-read it) and more honest awake-in-bed time. The estimator stays as an automatic fallback on nights without enough signal to run the model.",
    ],
  },
  {
    version: "1.150.0",
    date: "2026-07-15",
    changes: [
      "New illness radar: when your skin temperature, resting heart rate and HRV drift together in the direction that signals your body is fighting something — measured against your own baseline — your readiness detail now shows an advisory and lowers your readiness accordingly. It only speaks up once it has learned your baseline (about two weeks of nights), so it never cries wolf on a cold start.",
    ],
  },
  {
    version: "1.149.3",
    date: "2026-07-15",
    changes: [
      "Your readiness score now factors in your Recovery Index (how early in the night your resting heart rate settles) instead of treating it as a flat neutral — a night where your HR bottoms out early now nudges readiness up, a late-settling night nudges it down.",
    ],
  },
  {
    version: "1.149.2",
    date: "2026-07-15",
    changes: [
      "The Health tab's Lean Mass card is now a Body Composition card — alongside lean mass it shows your fat mass and estimated BMR (daily calories burned at rest), all derived from your logged weight and body-fat %.",
    ],
  },
  {
    version: "1.149.1",
    date: "2026-07-15",
    changes: [
      "Your nightly HRV from the ring is now calculated as a quality-gated median instead of a plain average — brief active moments during the night (and out-of-range readings) no longer drag the number around, so it better matches your true overnight recovery signal.",
    ],
  },
  {
    version: "1.149.0",
    date: "2026-07-15",
    changes: [
      "The workout-completion screen now has a \"Next workout\" card — tap Show to preview your next scheduled session's exercises with the actual weights, reps, and rest it'll prescribe (driven by the same AI periodization the workout screen uses), so you know what's coming before you even start it.",
    ],
  },
  {
    version: "1.148.1",
    date: "2026-07-15",
    changes: [
      "Fixed the rest-timer status-bar pill not actually appearing next to the clock (it was showing only as a notification in the shade). The countdown is now requested as a proper Android 16 \"Live Update\", so on Android 16 it shows as the pill with the ticking rest time. Requires reinstalling the app to take effect.",
    ],
  },
  {
    version: "1.148.0",
    date: "2026-07-15",
    changes: [
      "Nutrition tab: fixed today's burned calories inflating yesterday's macro ring, and the supplements checklist showing today's ticks while looking at a past day.",
      "Nutrition tab: Saved Meals, food library, meal-type settings, and \"recently logged\" now paint instantly on repeat visits instead of flashing a spinner; meal-type edits/deletes feel instant and a double-tap on delete no longer fires two requests.",
      "Nutrition tab: merged the weekly chart and logging-adherence cards into one, compacted the Saved Meals / End of Day buttons into a single row, and added a Water tile (today only) for quick water logging without leaving the tab.",
      "Fixed the weekly nutrition chart rendering its gridlines/bars solid black on some devices, and replaced a few hardcoded colors in the end-of-day review and supplements screens with the app's theme so they stay legible in light mode.",
    ],
  },
  {
    version: "1.147.0",
    date: "2026-07-14",
    changes: [
      "Your rest timer now shows a live countdown in the Android status-bar pill (next to the clock) while you're resting between sets — the same style of chip the phone's Clock app and YouTube Music use. It ticks down on its own even when you've switched to another app, and tapping it jumps you straight back into your workout. You can turn it off under Profile → Preferences → \"Rest Timer in Status Bar\". (On Android 16 it appears as the status-bar pill; on older Android it shows as a live countdown in the notification shade instead.)",
    ],
  },
  {
    version: "1.146.0",
    date: "2026-07-14",
    changes: [
      "The rest timer now keeps counting down on the \"All sets done!\" screen after you log the last set of an exercise, instead of disappearing — the last set is still awarded its rest period, and the ring rolls into a red \"Overtime\" count if you linger past it, exactly like between earlier sets.",
      "Removed the \"Next Session\" target-weights card from the per-exercise summary screen (the one shown after logging each exercise). The next-workout prescription is moving to the workout-completion screen instead, where it can show the whole next session at once.",
    ],
  },
  {
    version: "1.145.1",
    date: "2026-07-15",
    changes: [
      "Live heart rate now reads smoother during workouts and rests. Instead of showing the single most-recent heartbeat from the ring — which naturally jumps 10–20 bpm beat-to-beat and let the occasional misread value flash on screen — the app now shows the median of the most recent beats, so one bad reading can't spike the number. (Added an admin Live HR test console to verify this on-device.)",
    ],
  },
  {
    version: "1.145.0",
    date: "2026-07-14",
    changes: [
      "Tab switching is now instant, every time — the five main tabs (Home, Health, Workout, Nutrition, More) stay loaded in the background like a native app (think MyFitnessPal or Samsung Health), so tapping between them no longer waits on the network or rebuilds the screen. Your scroll position and place within each tab are kept exactly where you left them, and each tab quietly refreshes its data when you return to it.",
    ],
  },
  {
    version: "1.144.1",
    date: "2026-07-15",
    changes: [
      "Further fixed detected bedtimes that started too early on some nights. The previous fix anchored the night to when the ring's motion sensor began, but an evening where the ring briefly recorded a burst of activity before you were actually asleep could still push bedtime ~2 hours early (e.g. showing 8:28 pm for a 10 pm bedtime). The night is now anchored to when the ring begins continuously monitoring your heart rate — which only happens once you're actually asleep — so bedtime and total time asleep are correct even after an active evening. Nights that are genuinely split by a long mid-sleep wake are still kept whole.",
    ],
  },
  {
    version: "1.144.0",
    date: "2026-07-14",
    changes: [
      "Fixed a bug where the session-select week strip could briefly show the wrong \"today\" cell and rest/session state right after loading, because it computed today's date from the device's timezone instead of the same timezone the server uses to bucket your workouts.",
      "Fixed several places that computed \"today\" or date windows in the wrong timezone or with error-prone date math: the AI chat assistant's recent-workout/PR/milestone lookups, a handful of API routes that read a date from the URL, and the sleep widget on Home.",
      "Consolidated several duplicated formulas into a single shared implementation each: the AI \"how am I doing vs my plateau\" trend detector now uses the same regression as the strength-projection card; readiness/training-load score bands, sleep-stage colors, ACWR training-load bands, and the AI chat's target-weight rounding are now computed the same way everywhere they're shown.",
    ],
  },
  {
    version: "1.143.7",
    date: "2026-07-14",
    changes: [
      "Fixed a bug where two workout-load bar charts (in the Day-in-Review sheet and the session-effort trend) could render their bars solid black instead of the app's brand color. Also fixed the Day-in-Review sheet having extra padding at the bottom on devices with a gesture bar.",
      "Rebuilt the \"Day in review\" and \"Week in review\" home banners on a shared, more robust component — the dismiss (X) button is now a proper full-size tappable button instead of a small icon crammed inside the banner, and the day-review banner no longer overflows slightly off the right edge of the screen.",
      "Replaced a handful of hardcoded colors with the app's theme system so they stay legible in both light and dark mode (the rest-day icon, the Oura \"last synced\" stale indicator — which also now shows a warning icon instead of just changing color, an admin update-available banner, and the exercise-readiness mood card), and swapped a couple of emoji/text-glyph indicators for proper icons. Two admin screens' expand/collapse toggles now correctly announce their state to screen readers.",
    ],
  },
  {
    version: "1.143.6",
    date: "2026-07-14",
    changes: [
      "Performance pass across Home, Health, and Nutrition: several cards that used to flash a loading skeleton on every visit now paint instantly from cache instead; the Health screen's Oura, workout-density, and nutrition/activity trend cards now share a single data fetch instead of three separate ones; swiping between days in Nutrition no longer re-fetches your targets, meal types, and weekly summary on every swipe (just the day's food log) and no longer flashes blank while it loads; and the warm-up screen's muscle diagram no longer redraws every second.",
      "The workout load-comparison chart on the day-review screen and several Health cards no longer pull chart-rendering code into every page load, trimming the amount downloaded on first open.",
    ],
  },
  {
    version: "1.143.5",
    date: "2026-07-14",
    changes: [
      "Workout screen polish pass: the deload badge on the pre-workout exercise list is now a proper separate button instead of being nested inside the exercise row's tap target; set-log and set-complete haptic feedback fires instantly instead of waiting on the network; the session-effort (RPE) rating can now be changed after you've picked it, not just set once; and voice-logged weights now snap to your equipment's real increment (2.5 kg for barbells, 1.25 kg otherwise) instead of landing on an odd number.",
      "Fixed several small UI issues: the workout-select carousel dots are now real tappable buttons; borders and dividers that were hardcoded white now follow the light/dark theme properly; the exercise-summary screen's header icon and 1RM change indicator now use the correct icon; personal-record badges use the app's amber accent color instead of a plain yellow, and the PR share icon is visible without hovering; a few icon-only buttons got accessibility labels.",
      "The end-of-workout heart-rate card now shows a clear error with a Retry button if it can't load, instead of silently saying \"no data\"; the HR recovery chart's gridlines now render in the correct theme color instead of black.",
    ],
  },
  {
    version: "1.143.4",
    date: "2026-07-14",
    changes: [
      "AI-dynamic programs: your workout's prescribed weights now stay honest between the day it was planned and the day you actually train it. If you log fresh soreness today for a muscle the plan is targeting, that exercise now gets a lighter deload automatically — even though the plan itself was generated after your last session, not today. And if a plan sits unused long enough to expire, it no longer keeps driving your loaded weights — you fall back to your normal program.",
    ],
  },
  {
    version: "1.143.3",
    date: "2026-07-14",
    changes: [
      "Tidied up the admin Oura BLE debug screen. The single giant \"Advanced (raw protocol)\" panel is gone — the raw commands are now grouped by function (Connection, Heart rate, Accelerometer, History & sync, Measurements, Diagnostics), and each testing module (Step calibration, Live step test, Continuous capture, Battery soak, Sleep epochs) is its own collapsible section you expand only when needed. The log output now has a Copy button (and a Clear button), so you can grab the full log as text instead of screenshotting it.",
    ],
  },
  {
    version: "1.143.2",
    date: "2026-07-14",
    changes: [
      "Fixed two sleep-timing bugs on the Health sleep view. The wake time shown in the sleep detail no longer drifts a few minutes past your real wake-up (it occasionally read as a time in the future when opened just after waking) — it now shows the ring's actual recorded wake time, matching the chart below it. And a night's detected bedtime no longer starts too early when the ring recorded some evening wind-down before you were actually asleep: the sleep window is now anchored to when the ring's sleep-motion sensor actually starts, so bedtime and total time asleep reflect real sleep instead of pre-bed couch time.",
    ],
  },
  {
    version: "1.143.1",
    date: "2026-07-13",
    changes: [
      "Live HR during a workout now shows only while you're resting between sets (not mid-set, where the ring reads unreliably under grip and made the line look like it dropped then spiked). The per-exercise summary card now replays your full heart-rate trace for that exercise with each set marked, so you can see how your HR moved across the whole exercise.",
      "Every workout-phase action button (warm-up, pre-workout, Start/Log/Complete Set, exercise summary, and the done screen) now sits consistently higher above the phone's navigation bar so it's no longer cramped against the bottom edge; the in-workout Live HR card is more compact so the rest timer isn't squished; and the end-of-session HR Recovery graph is smoothed so the line reads cleanly instead of looking spiky.",
    ],
  },
  {
    version: "1.143.0",
    date: "2026-07-13",
    changes: [
      "The ring-only accurate step counter is live (opt-in): a new \"Continuous step capture\" toggle in the Oura BLE debug tools streams the ring's accelerometer continuously from 6am to 10pm, counts steps with the walking-rhythm gate (which ignores cooking, gesturing and desk motion), and records them as accurate step windows. Heart-rate and SpO₂ recording are untouched, workouts' live HR takes priority automatically, and the ring runs fully stock overnight. Battery level is logged every 5 minutes so the first day doubles as the battery test. Off by default.",
    ],
  },
  {
    version: "1.142.0",
    date: "2026-07-13",
    changes: [
      "Smarter autoregulation: if you rate a lift very hard (high RPE) AND don't finish the prescribed reps, the next session now eases the load 5–10% (scaled by how far short you fell) so you can hit the full rep count with clean reps. Previously it only backed a lift off when your estimated 1RM was also dropping, so a too-heavy weight you were grinding through could stay too heavy. A hard set where you still complete every rep is left alone — that's a productive hard session. Your target reps are kept; only the weight comes down.",
    ],
  },
  {
    version: "1.141.0",
    date: "2026-07-13",
    changes: [
      "New battery-soak test in the Oura BLE debug tools: one tap starts an all-day accelerometer streaming run (with steps recording paused but heart-rate/SpO₂ recording untouched), logs the ring's battery level every 5 minutes with automatic stream re-arming, and exports the drain curve as JSON. This measures the real battery cost of the upcoming ring-only accurate step counter before it's built.",
    ],
  },
  {
    version: "1.140.5",
    date: "2026-07-13",
    changes: [
      "Editing your program (changing an exercise's role, swapping exercises, or adjusting the time budget) now takes effect right away. Previously the AI kept using the recommendation it had already generated — so a role or structure change wouldn't show up until you completed that session again or the old recommendation expired (up to a week later). Now saving a program edit refreshes the recommendation the next time you open the session.",
    ],
  },
  {
    version: "1.140.4",
    date: "2026-07-13",
    changes: [
      "Fixed an edge case where deleting an abandoned (never-completed) workout could incorrectly reduce your training-phase session count, and made sure that count only ever reflects sessions you actually completed.",
    ],
  },
  {
    version: "1.140.3",
    date: "2026-07-13",
    changes: [
      "Small hygiene and performance cleanups: the pre-workout \"Starting in 3...2...1\" countdown no longer causes the whole screen to re-render every second, and a couple of other internal-only render efficiency fixes.",
    ],
  },
  {
    version: "1.140.2",
    date: "2026-07-13",
    changes: [
      "Fixed the rest timer beep/notification and on-screen ring going silent or mismatched during a superset — switching between exercises no longer clobbers the just-logged set's rest countdown, and a set with no configured rest time now gets a real countdown instead of staying silent. A workout resumed hours after the app was closed (or across midnight) no longer replays a stale timer — it now resets cleanly instead.",
    ],
  },
  {
    version: "1.140.1",
    date: "2026-07-13",
    changes: [
      "Offline-sync hardening: an edited or deleted set now correctly propagates to other devices instead of vanishing invisibly; a deleted workout session now disappears from this device's own history instantly instead of waiting for the next sync; exercise history now shows during a workout even offline; and a few other under-the-hood sync robustness fixes.",
    ],
  },
  {
    version: "1.140.0",
    date: "2026-07-13",
    changes: [
      "Your AI workout plans now learn your real warm-up and bar-load/transition times instead of always assuming a fixed 15% warm-up and a generous 4-minute barbell setup. Once you have enough logged history (about 8 sessions for warm-up, 5 logged transitions per exercise/equipment type), the plan uses your own median times — so if you consistently warm up faster and get to the bar quicker, that freed-up time automatically fills with more working sets. Until then it falls back to the previous safe estimates, so nothing changes early on.",
    ],
  },
  {
    version: "1.139.16",
    date: "2026-07-13",
    changes: [
      "Fixed several places where accepting/dismissing an AI prescription, editing a workout from the Health tab, or completing a workout could leave stale numbers cached for up to several hours (pre-workout cards, weights/strength trends, achievements). Today's recommended session no longer shows yesterday's rest-day banner if the app stayed open across midnight.",
    ],
  },
  {
    version: "1.139.15",
    date: "2026-07-13",
    changes: [
      "Offline-sync hardening: writes made offline for body metrics, activity logs, day check-ins, injuries, and supplements now get the same validation as the live app instead of silently accepting corrupted or malformed data on reconnect. Water quick-add from two devices now sums correctly instead of one overwriting the other. Fixed your lifetime stats (sessions/volume/sets) and phase-progress counters to self-correct if they ever drift out of sync with your actual workout history.",
    ],
  },
  {
    version: "1.139.14",
    date: "2026-07-13",
    changes: [
      "Nutrition hygiene pass: removed the non-functional \"save to my food library\" toggle from the food scan review screen (every logged food was already being saved), fixed a couple of small validation and display gaps, and touched up icon/color/touch-target polish across the nutrition and supplement screens.",
    ],
  },
  {
    version: "1.139.13",
    date: "2026-07-13",
    changes: [
      "Program editor: the exercise Role selector (Main Compound / Secondary Compound / Accessory) now shows for AI-dynamic programs too — previously it only appeared for phase-based programs, so you couldn't change an exercise's role.",
      "Program editor: each exercise's name is now shown on its own full-width line instead of a cramped field squeezed next to the action buttons, so names are readable again.",
    ],
  },
  {
    version: "1.139.12",
    date: "2026-07-13",
    changes: [
      "Consolidated the AI food-scan review screen's ingredient-weight-adjustment math onto the same formula used to actually log the meal, so the preview total can never drift from what gets saved.",
    ],
  },
  {
    version: "1.139.11",
    date: "2026-07-13",
    changes: [
      "Supplement reminders now cancel properly when you disable, delete, or turn off a supplement (and when you delete a meal type) instead of the old notification still firing. Your end-of-day digest now refreshes automatically after logging more food or training — it no longer shows lunchtime numbers all evening.",
    ],
  },
  {
    version: "1.139.10",
    date: "2026-07-13",
    changes: [
      "Fixed the food quick-edit sheet showing and saving the wrong quantity when editing a second log right after the first — edits and quantity updates now apply and reflect instantly. Logging a saved meal while viewing a past day now logs (and shows) on that day instead of writing to today. \"Add as new food\" from the meal builder no longer fails.",
    ],
  },
  {
    version: "1.139.9",
    date: "2026-07-13",
    changes: [
      "AI-dynamic training: the prescription card's displayed weight now always matches what the bar actually loads (barbell exercises round to the nearest 2.5kg pair instead of drifting 1.25kg light), one Gemini outage no longer costs two sessions of missing prescriptions, phase transitions are now validated instead of accepting any phase, and a new AI-dynamic program can no longer skip its baseline week just because an old program logged the same exercise name.",
    ],
  },
  {
    version: "1.139.8",
    date: "2026-07-13",
    changes: [
      "Fixed the Home Body Battery bar overflowing the right screen edge — it now sits within the same margins as the other cards.",
    ],
  },
  {
    version: "1.139.7",
    date: "2026-07-13",
    changes: [
      "AI-dynamic training: a card-initiated deload session no longer mints a personal record — deload state for these programs lives outside the automatic phase engine and wasn't being checked before deciding whether a set's estimated 1RM should count.",
    ],
  },
  {
    version: "1.139.6",
    date: "2026-07-13",
    changes: [
      "Fixed sleep nights showing far too much Awake time. A recent attempt to detect lying-awake-in-bed was over-eager and mislabelled normal light-sleep stirring as awake. Reverted it — Awake now reflects only clear wake again. Redecode a night (Oura BLE tester) to restage.",
    ],
  },
  {
    version: "1.139.5",
    date: "2026-07-13",
    changes: [
      "Weekly volume-vs-target tracking (AI-dynamic training) now measures the week using your local timezone instead of UTC — a session logged just after Monday midnight AEST previously could still count toward the prior week's total near a week boundary.",
    ],
  },
  {
    version: "1.139.4",
    date: "2026-07-13",
    changes: [
      "AI-dynamic training no longer forces a blanket emergency deload just because you have any active injury logged — a single minor injury now lets the AI weigh it alongside your other signals instead of always cutting the session to 2 sets at 50%.",
    ],
  },
  {
    version: "1.139.3",
    date: "2026-07-13",
    changes: [
      "Powerbuilding sessions now prescribe secondary compounds at a moderate load (a step below your main lift, a couple more reps) instead of the same near-max weight — so a session is one heavy anchor plus moderate volume, easier on time and recovery. The load still shifts with your phase.",
    ],
  },
  {
    version: "1.139.2",
    date: "2026-07-13",
    changes: [
      "AI-dynamic training now tracks whether you actually followed its last prescribed session, so future autoregulation (rep-completion-based load adjustments) can factor in real adherence instead of always assuming no data.",
    ],
  },
  {
    version: "1.139.1",
    date: "2026-07-13",
    changes: [
      "Fixed the Home streak resetting a day too early — it now allows two rest days in a row and only breaks on the third, matching the streak banner and the rest-day guidance (previously a second rest day, or a rest day next to an activity-only day, could reset it).",
    ],
  },
  {
    version: "1.139.0",
    date: "2026-07-13",
    changes: [
      "Live HR during a workout is now a full-exercise chart — it shows the whole exercise (peaks during lifts, dips during rest) with a dotted line marking each logged set, instead of just a rest-time sparkline.",
      "Fixed spurious HR readings (e.g. a stray 38/60 bpm mid-set): impossible jumps are now rejected and the big number reads from the cleaned signal, so a bad decode no longer flashes as your heart rate.",
      "Live HR keeps moving instead of freezing when the ring goes quiet, and the reading + trace now tint by heart-rate zone (Recovery → Peak).",
    ],
  },
  {
    version: "1.138.14",
    date: "2026-07-13",
    changes: [
      "Fixed a rare case where resuming the same exercise via Continue Workout could leave the next exercise's set weights blank or stale.",
    ],
  },
  {
    version: "1.138.13",
    date: "2026-07-13",
    changes: [
      "Fixed the Home, Nutrition and More screens so their content scrolls inside a fixed app frame instead of the whole page sliding under the bottom tab bar — the last cards (streak/rest banner, etc.) are no longer tucked behind the navigation.",
    ],
  },
  {
    version: "1.138.12",
    date: "2026-07-13",
    changes: [
      "Morning Check-in scales now read left-to-right from worst to best (good on the right), with a word under every rung — e.g. Wake mood shows Awful · Poor · Average · Good · Great — instead of only labelling the two ends.",
    ],
  },
  {
    version: "1.138.11",
    date: "2026-07-13",
    changes: [
      "AI-built powerbuilding programs now use one heavy compound per session (4×6 @80%) with moderate 4×8 @70% secondaries, instead of stacking three near-max lifts into every session — so new programs fit their time budget and are easier to recover from.",
    ],
  },
  {
    version: "1.138.10",
    date: "2026-07-13",
    changes: [
      "Fixed a bug where a manually-dialed set weight could get silently overwritten mid-exercise by a late background data refresh.",
    ],
  },
  {
    version: "1.138.9",
    date: "2026-07-12",
    changes: [
      "Admin: added an “Export active program” tool (Admin → tools) that copies your full program — every session's exercises with role, sets×reps@%, rest and estimated vs budgeted time — as text.",
    ],
  },
  {
    version: "1.138.8",
    date: "2026-07-12",
    changes: [
      "Fixed new personal records and XP earned during a workout disappearing from the done screen if the app refreshed mid-session.",
    ],
  },
  {
    version: "1.138.7",
    date: "2026-07-12",
    changes: [
      "Fixed a rendering glitch where a program with the same exercise twice in one session could misbehave on the pre-workout and warm-up screens.",
    ],
  },
  {
    version: "1.138.6",
    date: "2026-07-12",
    changes: [
      "Fixed voice-logged weight/reps outside the normal range (e.g. a mis-heard '0 reps') silently failing to save — they're now clamped to the same range the manual +/- controls allow.",
    ],
  },
  {
    version: "1.138.5",
    date: "2026-07-12",
    changes: [
      "Workout Review moved to More → Workout: each session in your active program now has a “Review” button.",
      "Workout Review now shows the full picture — every exercise the AI wanted to drop, including the ones it kept to protect a muscle you're under-target on — and frames the time against your full session budget (warmup + working).",
      "Sessions now plan to use the full hour minus warmup (no separate finish-early buffer) — you'll still finish early as your real rest/set times come in under the estimates.",
    ],
  },
  {
    version: "1.138.4",
    date: "2026-07-12",
    changes: [
      "Fixed the training-load history chart losing continuity after a session is renamed — it now matches by the session's stable id instead of its (possibly changed) name.",
    ],
  },
  {
    version: "1.138.3",
    date: "2026-07-12",
    changes: [
      "Fixed workout recaps not updating after editing or deleting an exercise log — the AI-generated summary now regenerates instead of describing the pre-edit session forever.",
    ],
  },
  {
    version: "1.138.2",
    date: "2026-07-12",
    changes: [
      "Fixed a bug where editing or deleting an older workout log could incorrectly resurrect a deloaded set's inflated number as your personal record.",
    ],
  },
  {
    version: "1.138.1",
    date: "2026-07-12",
    changes: [
      "Fixed step counts (and other ring data) not updating on their own — the app now refreshes automatically after the ring syncs in the background, instead of only after a manual pull-to-sync.",
    ],
  },
  {
    version: "1.138.0",
    date: "2026-07-12",
    changes: [
      "New: Workout Review — tap “Review & adjust” on your recommended session and the AI checks it against your recent timing, RPE, soreness and weekly volume, then proposes dropping or tuning exercises so the session fits its time budget. Review the changes and apply each one for just this cycle or permanently.",
    ],
  },
  {
    version: "1.137.11",
    date: "2026-07-12",
    changes: [
      "Fixed the workout summary sometimes showing a different estimated 1RM than what actually got saved during a baseline (AMRAP) testing phase.",
    ],
  },
  {
    version: "1.137.10",
    date: "2026-07-12",
    changes: [
      "Fixed a bug where a superset with unequal set counts (e.g. 3 sets on one exercise, 4 on its partner) could end the workout before the longer exercise's extra sets were logged.",
    ],
  },
  {
    version: "1.137.9",
    date: "2026-07-12",
    changes: [
      "Fixed a bug where rapidly double-tapping \"Complete\" on a workout set could log the same set twice.",
    ],
  },
  {
    version: "1.137.8",
    date: "2026-07-12",
    changes: [
      "Fixed a crash that made the Home and Health screens fail to load (\"Something went wrong\") when the heart-rate chart had a gap in the ring's coverage.",
    ],
  },
  {
    version: "1.137.7",
    date: "2026-07-12",
    changes: [
      "Fixed a bug where completing a single-exercise workout could silently fail to save — no completion time, no XP/PR, no calendar event — while multi-exercise workouts were unaffected.",
    ],
  },
  {
    version: "1.137.6",
    date: "2026-07-12",
    changes: [
      "Fixed several save/delete actions (morning check-in, end-of-day review, session RPE, supplement deletion, saved-meal deletion, AI prescription accept/transition) that could silently report success even when the request actually failed.",
    ],
  },
  {
    version: "1.137.5",
    date: "2026-07-12",
    changes: [
      "Home: the early-deload card no longer marks a deload as started if the save fails — it now shows an error and lets you retry.",
    ],
  },
  {
    version: "1.137.4",
    date: "2026-07-12",
    changes: [
      "Health tab: reopening a day's detail overlay now paints instantly from cache instead of re-fetching every time.",
    ],
  },
  {
    version: "1.137.3",
    date: "2026-07-12",
    changes: [
      "Overview: logging a body-metric value (weight, steps, calories, macros, measurements) now saves offline-first and syncs in the background instead of requiring a live connection.",
    ],
  },
  {
    version: "1.137.2",
    date: "2026-07-12",
    changes: [
      "Health tab: today's weight/steps tiles no longer show blank on a fresh offline app-open — they were only ever filled in from the network before this fix.",
    ],
  },
  {
    version: "1.137.1",
    date: "2026-07-12",
    changes: [
      "Health tab: cards that failed to load their data (nutrition/activity trends, workout density, correlation trends) now show a short message instead of silently disappearing.",
    ],
  },
  {
    version: "1.137.0",
    date: "2026-07-12",
    changes: [
      "Body tab regrouped under labelled sections (Body, Sleep, Heart & Recovery, Activity & Intake, Ring, Injuries) instead of one long scattered scroll — heart data used to be spread across four separate spots.",
      "Removed the card-reorder button in the Health tab header, which hadn't actually done anything for a while.",
    ],
  },
  {
    version: "1.136.1",
    date: "2026-07-12",
    changes: [
      "Health tab: the weekly training stats and body-metric trends now paint instantly on a repeat visit instead of flashing a loading skeleton, and the whole card fleet renders a bit smoother while you interact with the screen.",
    ],
  },
  {
    version: "1.136.0",
    date: "2026-07-12",
    changes: [
      "Health tab: removed several Oura cards that went dark after the ring re-key and could never show data again (Activity/Stress & Recovery/Advanced sub-cards, the Body-tab indicators strip, and dead bedtime/temperature-deviation cards on the detail pages) — what's left actually reflects live ring data.",
      "Sleep sessions now capture a respiratory rate from the ring's raw beat data, and the sleep card's breaths/min chip is live again.",
      "The heart-rate chart no longer draws a fake flat line across gaps where the ring wasn't recording, and never disappears entirely — it now shows an empty state instead. The heart-rate detail page also gets the full 24h chart.",
    ],
  },
  {
    version: "1.135.1",
    date: "2026-07-12",
    changes: [
      "Health tab: fresher data after logging a set, water, or a walk (fixed several cache-refresh gaps), and the AI insight card no longer burns through its hourly budget on a few visits.",
    ],
  },
  {
    version: "1.135.0",
    date: "2026-07-12",
    changes: [
      "Workout planning now learns your real per-set work and rest times (per exercise, per effort band) and reserves a finish-early margin — sessions are planned to end ~10% under your time budget.",
    ],
  },
  {
    version: "1.134.0",
    date: "2026-07-12",
    changes: [
      "Home screen keeps working offline for sleep, streaks/week strip and weekly totals (they now paint from your on-device data first). Faster and smoother home overall — fewer re-renders, a leaner screen, and cleaned-up colours/tap targets for accessibility.",
    ],
  },
  {
    version: "1.133.0",
    date: "2026-07-11",
    changes: [
      "Instant tab switching and faster app open — navigation reuses cached screens instead of refetching, the cached app shell paints immediately on open, and More-tab pull-to-sync no longer clears every screen's cached data. Splash screen on launch (takes effect after the next app update).",
    ],
  },
  {
    version: "1.132.0",
    date: "2026-07-11",
    changes: [
      "Readiness score now builds its own personal baselines from your ring data (14+ nights of HRV, resting heart rate, temperature and sleep history) instead of a crude sleep+load estimate, closing the gap the frozen Oura Cloud sync left behind. Nightly temperature deviation is computed for the first time too.",
    ],
  },
  {
    version: "1.131.0",
    date: "2026-07-11",
    changes: [
      "Walk detection is now triggered by the ring's own paired step-gate windows instead of only the phone's motion sensor, and GPS now shuts itself off reliably (a timer-independent watchdog force-stops it even if the screen has been off for a while) — should mean noticeably less battery drain from background walk detection.",
    ],
  },
  {
    version: "1.130.1",
    date: "2026-07-11",
    changes: [
      "Home: faster refresh (ring drain instead of a dead cloud sync call), the streak/calendar now update immediately after completing a workout instead of waiting on the network, and one fewer redundant request per load.",
    ],
  },
  {
    version: "1.130.0",
    date: "2026-07-11",
    changes: [
      "The app now opens and works with no signal — a proper \"you're offline\" screen instead of a blank error page, an \"Offline — showing saved data\" indicator, and your recently-visited screens keep working without a connection.",
    ],
  },
  {
    version: "1.129.1",
    date: "2026-07-11",
    changes: [
      "Live workout HR now holds your last reading instead of blanking, the graphs are averaged for a smoother line, and \"Measure now\" moved to the Body/Health screen.",
    ],
  },
  {
    version: "1.129.0",
    date: "2026-07-11",
    changes: [
      "Sleep staging now catches quiet wakefulness — lying awake in bed (e.g. on your phone) with your heart rate and movement both mildly up. Previously that read as light sleep because neither signal alone crossed the wake threshold; now a sustained stretch of both together is correctly marked awake, so time-awake and time-asleep are more honest. Still, motionless drifting-off after it stays counted as sleep. Redecode a past night to restage.",
    ],
  },
  {
    version: "1.128.1",
    date: "2026-07-11",
    changes: [
      "Stopped firing the frozen Oura Cloud sync on app open when the ring's direct connection already has fresh data — the More page's ring status now shows an honest \"Ring synced\" time instead of a stale-looking Cloud sync timestamp.",
    ],
  },
  {
    version: "1.128.0",
    date: "2026-07-11",
    changes: [
      "The ring now automatically switches to accurate live step counting when it detects you walking (while the app is open), instead of only ever using the rough estimate — corrects your step count in real time without needing to manually run the tester.",
    ],
  },
  {
    version: "1.127.0",
    date: "2026-07-11",
    changes: [
      "The ring's live step counter (accessed from the admin Oura BLE tester) can now save its accurate count for a walk, which corrects that day's step total immediately instead of only ever using the rough estimate.",
    ],
  },
  {
    version: "1.126.0",
    date: "2026-07-10",
    changes: [
      "Sleep stages read REM as connected cycles now, not scattered minutes. The stager decides REM and light sleep across a whole bout at once instead of one 5-minute block at a time, so a brief dip in the middle of a REM cycle stays REM — closer to how real sleep flows. Deep sleep is unchanged. Redecode a past night (Oura BLE tester) to restage your history.",
    ],
  },
  {
    version: "1.125.0",
    date: "2026-07-10",
    changes: [
      "Steps are back — estimated directly from the ring over Bluetooth. The ring's motion data now drives a daily step estimate (calibrated against counted walks), so step tiles fill again for the first time since the ring left the Oura cloud. It's an estimate: steady walking counts reliably, very slow ambling can under-count, and desk activity never counts as steps.",
      "New in the Oura BLE tester: a live step test that streams the ring's realtime accelerometer and counts steps as you walk — the trial run for a future, more accurate step counter.",
    ],
  },
  {
    version: "1.124.10",
    date: "2026-07-10",
    changes: [
      "Fixed the ring's \"Time Worn\" stat and trend overstating how long you'd worn it today (it was comparing against a full 24 hours instead of the time that had actually passed).",
      "The ring battery on Body/Health, More, and the status chip now shows \"Not live\" instead of a stale-looking percentage, since the Oura Cloud stopped receiving updates after switching to direct ring connection.",
    ],
  },
  {
    version: "1.124.9",
    date: "2026-07-10",
    changes: [
      "Fixed the app sometimes yanking you back to Home mid-navigation right after opening it — this happened if you tapped away from Home before a background sign-in check finished.",
      "Non-admin visits to the admin screen now bounce back to Home instantly instead of a brief pause first.",
    ],
  },
  {
    version: "1.124.8",
    date: "2026-07-10",
    changes: [
      "Fixed the Home AI daily/weekly update cards being able to push the whole page sideways and enable horizontal scrolling when the update contained a very long word or an equation.",
    ],
  },
  {
    version: "1.124.7",
    date: "2026-07-10",
    changes: [
      "Fixed a bug where deleting a workout on one device could make it silently reappear later after syncing — deletes now propagate properly instead of only removing the workout from where you deleted it.",
      "Fixed logging a brand-new food item while offline sometimes failing to save at all.",
    ],
  },
  {
    version: "1.124.6",
    date: "2026-07-10",
    changes: [
      "Fixed completed exercises briefly showing as unmarked when reopening or finishing a workout — the green checkmarks now appear immediately instead of flashing blank for about a second.",
    ],
  },
  {
    version: "1.124.5",
    date: "2026-07-10",
    changes: [
      "The app should feel a lot snappier now — switching between the bottom-nav tabs (Home, Workout, Health, More) and edge-swiping between them used to wait on a ~0.2s slide animation before the new screen appeared; it now just paints immediately. Also removed an extra database round-trip that ran every time you opened Health.",
    ],
  },
  {
    version: "1.124.4",
    date: "2026-07-10",
    changes: [
      "REM detection now leans harder on your breathing pattern (which cleanly marks REM on your ring). Adjusting the REM threshold alone had stopped making any difference, so this uses the stronger signal instead. Tap Sync/Redecode to recompute recent nights, then check REM on the Sleep screen — if it's still short of your usual amount, the ring's own signal has hit its limit and the remaining gap needs the on-device model route.",
    ],
  },
  {
    version: "1.124.3",
    date: "2026-07-10",
    changes: [
      "Fixed a batch of small caching bugs across the app — Health/Nutrition sometimes disagreeing on your weight trend, phase labels on workout cards taking up to 6 hours to update after an editing your program, \"trained today\" occasionally showing stale from a previous day, and a few screens (day review, health timeline, profile) refreshing slower than they should after a save. No visible redesign — things should just feel a little more up-to-date everywhere.",
    ],
  },
  {
    version: "1.124.2",
    date: "2026-07-10",
    changes: [
      "Nudged REM detection up again on ring-only nights — it was still reading low (around half your usual amount). Tap Sync/Redecode to recompute recent nights, then check REM on the Sleep screen.",
    ],
  },
  {
    version: "1.124.1",
    date: "2026-07-09",
    changes: [
      "Sleep staging now reads your breathing regularity to spot REM. During REM sleep breathing gets erratic; in deep sleep it's steady — the ring's beat-to-beat timing carries that rhythm, so we use it as an extra REM signal on top of heart rate. This should lift REM detection on nights read directly from the ring, which had been reading low. Tap Sync/Redecode to recompute past nights.",
    ],
  },
  {
    version: "1.124.0",
    date: "2026-07-09",
    changes: [
      "Your Activity score chip is back too — it now computes its own 0–100 score from your steps/active calories (relative to your own recent average) plus credit for logged gym volume, so a heavy lifting day with a low step count no longer scores as sedentary. It no longer depends on the cloud-only Oura activity score, which has been frozen since the ring switched to reading directly over Bluetooth.",
    ],
  },
  {
    version: "1.123.1",
    date: "2026-07-09",
    changes: [
      "Tuned the new Sleep score so it's harder to max out — a normal good night was scoring in the mid-90s, leaving almost no room above it. Scores now sit a bit lower across the board, with 90+ reserved for genuinely excellent nights. Tap Sync/Redecode to recompute past nights.",
    ],
  },
  {
    version: "1.123.0",
    date: "2026-07-09",
    changes: [
      "Your home-screen Sleep and Readiness score chips are back — they'd been blank since the ring switched to reading directly over Bluetooth. Sleep now gets its own 0–100 score computed from your night (duration, efficiency, REM/deep when available, how long you took to fall asleep, restlessness and sleep timing), and Readiness falls back to the app's own recovery score when there's no cloud score. Each chip now lights up on its own as its data becomes available, instead of the whole row waiting for everything.",
    ],
  },
  {
    version: "1.122.20",
    date: "2026-07-09",
    changes: [
      "Another small nudge to REM sleep detection on ring-only nights — it's been climbing steadily toward your usual range with each pass and this continues that trend. Tap Sync/Redecode to recompute past nights.",
    ],
  },
  {
    version: "1.122.19",
    date: "2026-07-09",
    changes: [
      "Fixed sleep nights showing a time range that didn't add up to the total minutes shown below it (e.g. a night looked like it was missing 10-15 minutes). The displayed sleep window now always matches the stage breakdown and the sleep-stages chart. Also nudged REM detection up again — it was still reading a bit low on ring-only nights. Tap Sync/Redecode to recompute past nights.",
    ],
  },
  {
    version: "1.122.18",
    date: "2026-07-09",
    changes: [
      "Brief movement during the night (a single 5-minute stir) no longer gets subtracted from your total sleep time — it's now counted as sleep with a restless period noted, matching how it's actually experienced. A sustained awakening (10+ minutes of movement) still counts as real awake time. Also improved REM detection — REM sleep was being under-counted on nights read directly from the ring; the detection now better matches how your night actually played out. Tap Sync/Redecode to recompute past nights.",
    ],
  },
  {
    version: "1.122.17",
    date: "2026-07-09",
    changes: [
      "Fixed some nights showing a very long time to fall asleep (e.g. 105 minutes / a post-midnight sleep start) when you actually fell asleep much earlier. The sleep detection used to treat an elevated heart rate as \"still awake\" even if you were lying completely still — but early-night sleep can run at a higher heart rate. It now counts a still stretch (no movement recorded) as sleep even if your heart rate is up, so onset latency and sleep start reflect when you really fell asleep. Genuinely restless time before sleep (with movement) still counts as onset latency. Tap Sync/Redecode to recompute past nights.",
    ],
  },
  {
    version: "1.122.16",
    date: "2026-07-09",
    changes: [
      "Pull down to refresh on any screen now also forces an immediate sync of your ring's latest recorded data (heart rate, sleep, temperature, SpO₂), instead of waiting for the automatic hourly background sync.",
    ],
  },
  {
    version: "1.122.15",
    date: "2026-07-09",
    changes: [
      "Live heart rate now saves ring battery by only actively measuring during your rest between sets — when your hand is still and the reading is good. During a set it coasts on your most-recent reading (a heart-rate reading mid-set is unreliable anyway since you're moving), then springs back to live the moment you rest. You can still tap Measure any time to force a fresh reading.",
    ],
  },
  {
    version: "1.122.14",
    date: "2026-07-09",
    changes: [
      "Sleep times now show when you actually fell asleep and woke up, not when you got into bed. The time range on each night (and the summary card) is the real sleep window, and the metric that used to show a 'fell asleep' clock time now just shows the sleep latency (how long it took to drop off). Times are read from the sleep stages, so they line up with the hypnogram.",
    ],
  },
  {
    version: "1.122.13",
    date: "2026-07-09",
    changes: [
      "Live heart rate during a workout is now confirmed working and got a cleaner card, plus a Measure button you can tap to grab a fresh reading on demand (hold your ring hand still for a few seconds — the ring's sensor needs stillness). It also refreshes a bit more often now. Best used during rest between sets to watch your heart rate recover.",
    ],
  },
  {
    version: "1.122.12",
    date: "2026-07-09",
    changes: [
      "Fixed sleep nights showing wrong bedtimes and wake times (e.g. a 7:40pm bedtime or a 2:59pm wake-up). A short evening rest or afternoon nap the ring recorded as its own session was being merged into that night, dragging the start earlier or the end later. Each night now only includes its actual continuous sleep period; separate naps no longer distort it. No re-sync needed — this corrects the display immediately.",
    ],
  },
  {
    version: "1.122.11",
    date: "2026-07-09",
    changes: [
      "Live HR now tries to get a truly-live reading during a workout by actively asking the ring to take an on-demand heart-rate measurement (the same thing the official Oura app's \"Measure now\" does), re-triggered every 15 seconds. For the best reading, stay relatively still between sets — the ring's optical sensor needs a few seconds without motion. Requires the new app build; if the live burst doesn't come through it falls back to the most-recent recorded value.",
    ],
  },
  {
    version: "1.122.10",
    date: "2026-07-09",
    changes: [
      "Live HR during a workout now works by reading your ring's most-recently-recorded heart rate (refreshed about every 15 seconds), since the ring won't stream a truly-live beat over Bluetooth. So the number is near-live — a few seconds behind rather than instant — which is still enough to watch your heart rate recover between sets. Shows a dash if the ring hasn't recorded a recent beat.",
    ],
  },
  {
    version: "1.122.9",
    date: "2026-07-09",
    changes: [
      "Improved REM sleep detection. The stager now reads how spread-out your heartbeats are within each 5-minute block — REM comes with irregular, surging heart rate that a simple 5-minute average hides, so more genuine REM is now picked up instead of being called Light. Deep and Light are unchanged where the beat pattern is steady. Tap Sync/Redecode to recompute past nights.",
    ],
  },
  {
    version: "1.122.8",
    date: "2026-07-09",
    changes: [
      "The sleep detail view now shows when you actually fell asleep and how long it took, right next to your average heart rate — so you can see the onset latency directly instead of only the small badge on the sleep card.",
    ],
  },
  {
    version: "1.122.7",
    date: "2026-07-09",
    changes: [
      "Sleep onset (how long it took you to fall asleep) is now worked out from your heart rate settling for the night, instead of being counted from the moment the ring thought you were in bed. Time spent lying awake before your heart rate drops is now shown as onset latency rather than sleep, so total sleep time and efficiency better match when you actually fell asleep. The latency is now pinpointed to the exact heart-rate reading where you settled — down to the second — rather than rounded to the nearest 5 minutes. Tap Sync/Redecode to recompute past nights.",
    ],
  },
  {
    version: "1.122.6",
    date: "2026-07-09",
    changes: [
      "Completes the previous sleep-duration fix: re-rolling a night now clears the old split-chunk rows before writing the merged one, so nights that were stuck showing an inflated total (e.g. 15h) actually correct on Sync/Redecode instead of staying doubled.",
    ],
  },
  {
    version: "1.122.5",
    date: "2026-07-09",
    changes: [
      "Fixed some nights showing an impossible total sleep time (e.g. 15h). When the ring recorded a night in more than one chunk (a long wake, or lying still in the evening), the chunks were being added together. Those chunks are now merged into one night, so durations are realistic. Tap Sync/Redecode to correct affected nights.",
    ],
  },
  {
    version: "1.122.4",
    date: "2026-07-09",
    changes: [
      "Live HR during a workout now asks the ring to stream more aggressively (turns on the exercise-HR trace and a faster HR mode, not just the standard live mode) to try to fix the readout showing a dash. This needs the new app build to take effect, and it's still experimental — if it doesn't stream, the diagnostics view will say so and we'll switch to showing your most-recent recorded heart rate instead.",
    ],
  },
  {
    version: "1.122.3",
    date: "2026-07-09",
    changes: [
      "Sharpened sleep-stage detection using more of the signals real sleep research relies on: how steady your heart rate is (steady ⇒ deep, fluctuating ⇒ REM), your skin temperature (warmer ⇒ deep), and the time of night (deep is weighted earlier, REM later). Heart rate and HRV still lead; these refine the Deep-vs-REM call. Tap Sync/Redecode to re-roll recent nights.",
    ],
  },
  {
    version: "1.122.2",
    date: "2026-07-09",
    changes: [
      "Fixed sleep stages collapsing to almost all Light with little/no REM. The Deep/REM/Light split is now derived from each night's own heart-rate and HRV patterns — Deep when your heart rate is low and HRV high, REM when heart rate rises and HRV drops — so the mix reflects that night's real data and varies naturally night to night (a night with little deep genuinely shows little deep, not a padded average). Sparse HRV gaps are filled from nearby readings so nights no longer wash out to all Light. Tap Sync/Redecode to re-roll recent nights. (Sleep start/end time accuracy is a separate follow-up.)",
    ],
  },
  {
    version: "1.122.1",
    date: "2026-07-09",
    changes: [
      "Added a diagnostics view to the workout Live HR card (tap the small activity icon next to \"Live HR\") to help track down why heart rate isn't showing. It reports whether any data is reaching the app from the ring, which kinds of frames arrive, whether they decode to a heart rate, and lets you copy the raw frames — so the \"—\" case can be pinned to either the ring not streaming or a decoding problem.",
    ],
  },
  {
    version: "1.122.0",
    date: "2026-07-09",
    changes: [
      "Sleep stages are back — the hypnogram (Deep/Light/REM/Awake), stage durations, efficiency, sleep latency and awakenings are now computed on-device from the ring's movement, heart rate, HRV and temperature, since the ring no longer sends stages to the cloud. This is our own estimate (not Oura's algorithm) so it won't match exactly, but it fills in the full sleep picture. Tap Sync/Redecode to backfill recent nights.",
    ],
  },
  {
    version: "1.121.2",
    date: "2026-07-09",
    changes: [
      "Fixed wrong sleep end times (some showing afternoon/evening) and the occasional duplicate night. The ring's short bedtime fragments were being treated as whole sleep windows; sleep is now detected from the full night's sleep signals, so start and end times are accurate and each night appears once (tap Sync/Redecode to correct past nights).",
    ],
  },
  {
    version: "1.121.1",
    date: "2026-07-09",
    changes: [
      "Fixed last night's HRV and resting heart rate sometimes showing blank on the Health screen. When the ring hadn't yet finalised its own bedtime for a just-finished night, that night was skipped — now sleep is detected from the ring's sleep signals too, so HRV and resting heart rate fill in for every night (tap Sync/Redecode to backfill).",
    ],
  },
  {
    version: "1.121.0",
    date: "2026-07-08",
    changes: [
      "Redesigned the sleep hypnogram into a cleaner banded ribbon — each stage (Awake, REM, Light, Deep) sits in its own lane with connected transitions, so a night's sleep architecture reads at a glance. Prepared the ring's own sleep-stage data to feed it directly once the ring's overnight stage events are captured.",
    ],
  },
  {
    version: "1.120.6",
    date: "2026-07-08",
    changes: [
      "Added a live heart-rate readout on the rest and exercise-summary screens during a workout, so you can watch your heart rate recover between sets. It reads directly from your ring; if the ring isn't streaming it simply shows a dash.",
    ],
  },
  {
    version: "1.120.5",
    date: "2026-07-08",
    changes: [
      "The workout HR chart on the done screen now shades your working sets, so you can see heart rate climb during each set and recover in the rest between them. It reads the heart rate captured directly from the ring during the session and loads without waiting on a cloud sync.",
    ],
  },
  {
    version: "1.120.4",
    date: "2026-07-08",
    changes: [
      "Fixed the ring's sleep data failing to save after a sync. Each ring sleep window is now updated in place, so a re-sync no longer collides with the previously-stored copy of the same night — sleep, and the metrics derived from it, save reliably.",
    ],
  },
  {
    version: "1.120.3",
    date: "2026-07-08",
    changes: [
      "Made the ring's health-data processing resilient: heart-rate, HRV, SpO₂, sleep and wear-time are now written independently, so if one step hits an error the others still save (previously a single failing step could silently leave a whole day's SpO₂ blank). The admin Redecode tool now also reports exactly which step failed.",
    ],
  },
  {
    version: "1.120.2",
    date: "2026-07-08",
    changes: [
      "Fixed the ring's SpO₂ not showing for a day when a night's readings straddled midnight. SpO₂ is now recorded against each reading's own date, so the day holding most of the night (which was previously left blank) fills correctly.",
    ],
  },
  {
    version: "1.120.1",
    date: "2026-07-08",
    changes: [
      "Fixed the admin Oura BLE \"Redecode\" failing with a 500 on a large history. The timestamp-repair step is now done in bounded batches so it can't exceed the database statement timeout, and the endpoint reports the real reason if any step fails instead of a blank error.",
    ],
  },
  {
    version: "1.120.0",
    date: "2026-07-08",
    changes: [
      "SpO₂ now fills from the ring over Bluetooth. The Ring 5 sends raw optical values rather than a computed percentage, so the app now converts them with Oura's own calibration formula — the Health SpO₂ card shows a nightly estimate again.",
      "The \"Heart rate · today\" chart is back. Heart-rate samples recorded by the ring (sleep beats and daytime always-on readings) are rolled into a 5-minute series that feeds the Home and Health heart-rate charts.",
      "Heart rate during workouts is stored at 15-second resolution (5-minute bins elsewhere), so workout sessions can be charted through sets and rests once enough in-gym data accumulates.",
      "Ring wear time is back. Days are scored by how much of the day the ring recorded on-finger signals, so the Health wear-time trend and low-wear confidence warnings work again without the Oura cloud.",
      "The HRV card now correctly says rMSSD (the measure the ring reports) instead of SDNN.",
    ],
  },
  {
    version: "1.119.5",
    date: "2026-07-08",
    changes: [
      "Fixed the Oura ring resting heart rate reading far too low (e.g. 30 bpm). A single long gap between beats decodes to an artificially low rate; resting HR is now the lowest 5-minute average across the night (matching how Oura computes it) rather than the single lowest beat, and implausible values are filtered out. Ring sleep sessions also now show a sleep duration.",
    ],
  },
  {
    version: "1.119.4",
    date: "2026-07-08",
    changes: [
      "Oura ring sleep data now reaches the Health screens. The ring doesn't broadcast a \"bedtime\" marker over Bluetooth (Oura works that out in its cloud), so the app now detects your sleep window from the ring's own sleep-tracking signal — last night's HRV and resting heart rate now show up on the Health tab.",
      "Admin: tidied the Tools tab — the Oura BLE console is now up top, and the one-off \"fix lbs logged as kg\" utility moved into a collapsible \"Additional tools\" section.",
    ],
  },
  {
    version: "1.119.3",
    date: "2026-07-08",
    changes: [
      "Fixed overnight Oura ring syncs failing to save heart-rate / HRV / SpO₂ / sleep data. A debug event carrying an embedded zero byte was rejected by the database and stalled every upload after it, so the ring's data never landed. Those events are now cleaned before storage, and the decoder can never again jam the sync — ring data lands reliably.",
    ],
  },
  {
    version: "1.119.2",
    date: "2026-07-07",
    changes: [
      "Oura direct-BLE reliability: the ring sync service now restarts automatically after a phone reboot or app update, and the tester offers a one-tap prompt to exempt the app from battery optimization so Android/Samsung doesn't kill background syncing. Ring data frames are also batched across the native bridge (one crossing per ~100 events instead of one each) for smoother, lower-overhead drains.",
    ],
  },
  {
    version: "1.119.1",
    date: "2026-07-07",
    changes: [
      "Fixed a bug where an overnight Oura ring sync could fail to save any data — the rollup that turns raw ring samples into sleep and heart-rate metrics choked on a full night's worth of samples, which stalled the whole upload. Ring data now lands reliably, and a failed rollup can never block the raw data from being stored.",
      "Fixed the weather forecast not loading (a Content-Security-Policy setting was blocking the weather service).",
      "Oura ring tester (admin) now shows exactly what's being pulled off the ring: per-event decoded fields, HRV and SpO₂ readings, undecoded event types highlighted for follow-up, and the current sync cursor.",
    ],
  },
  {
    version: "1.119.0",
    date: "2026-07-07",
    changes: [
      "Oura direct-BLE: syncing is now fully hands-off. The ring's history drains automatically on every connect and hourly while connected, and the app's native service uploads the data to the server itself — no need to keep the tester screen open. The sync position still only advances once the server confirms storage, so nothing is lost if an upload fails; drains also run at high Bluetooth priority for faster syncs. Kotlin code is now compile- and test-gated in CI, which also publishes a ready-to-install debug APK for every change.",
    ],
  },
  {
    version: "1.118.0",
    date: "2026-07-07",
    changes: [
      "Oura direct-BLE now turns raw ring data into real health metrics: sleep sessions (bedtime window, sleep stages, efficiency, sleep heart rate and HRV) and daily HRV / resting-HR / SpO₂ now flow from the ring straight into the Health screens — no Oura Cloud needed. Also decodes 25+ more ring event types (activity/MET, motion, sleep summaries, bedtime), timestamps every sample against a persisted ring-clock anchor, and adds a Redecode button that retroactively re-processes stored data whenever decoding improves.",
    ],
  },
  {
    version: "1.117.5",
    date: "2026-07-07",
    changes: [
      "Oura direct-BLE: fixed a data-loss bug where the ring's sync position could move past events that weren't actually saved to the server — the position now only advances after the server confirms storage, and failed uploads retry instead of being dropped. Added a \"Full re-sync\" that re-pulls the ring's entire buffer (safe to repeat) to recover anything previously missed.",
    ],
  },
  {
    version: "1.117.4",
    date: "2026-07-07",
    changes: [
      "Oura direct-BLE: ring samples are now anchored to real wall-clock time (instead of the moment they were synced), so a backfilled night lands on its actual timestamps. The tester now shows each metric's real measured time, its sampling cadence, and the data's time span.",
    ],
  },
  {
    version: "1.117.3",
    date: "2026-07-07",
    changes: [
      "Oura direct-BLE: the ring connection now starts automatically when the app opens — no need to tap Start. The tester's frame list also labels the last few connection acknowledgements (time sync, notifications) by name.",
    ],
  },
  {
    version: "1.117.2",
    date: "2026-07-07",
    changes: [
      "Oura direct-BLE: the ring's measurement features (heart rate, SpO₂) are now switched on automatically when the ring connects, so it actually records biometrics to its history instead of only system events. History now drains in full on each sync instead of one small batch at a time.",
    ],
  },
  {
    version: "1.117.1",
    date: "2026-07-07",
    changes: [
      "Reliability: a transient database hiccup during a deploy could leave the whole app showing \"Something went wrong\" until a manual restart — the startup now recovers on its own.",
    ],
  },
  {
    version: "1.117.0",
    date: "2026-07-07",
    changes: [
      "Oura direct-BLE: the ring's history is now decoded (heart rate, temperature, HRV, SpO₂, battery) and recorded to the database. The admin BLE screen was rebuilt into a cleaner tester showing the latest recorded values and a one-tap Sync.",
    ],
  },
  {
    version: "1.116.4",
    date: "2026-07-07",
    changes: [
      "Oura BLE debug screen: reverted the ring connection back to a direct connect after on-device testing showed it was less reliable than before.",
    ],
  },
  {
    version: "1.116.3",
    date: "2026-07-07",
    changes: [
      "Oura BLE debug screen: retry the ring connection a couple of times before giving up and re-scanning, and fixed the first retry delay firing later than intended.",
    ],
  },
  {
    version: "1.116.2",
    date: "2026-07-07",
    changes: [
      "Oura BLE debug screen: fixed a race that could cause two overlapping connection attempts to the ring, added a settle delay to reduce generic Android BLE connect failures, guarded the Start service button against double-taps, and switched the log to your local time instead of raw timestamps.",
    ],
  },
  {
    version: "1.116.1",
    date: "2026-07-07",
    changes: [
      "Fixed the Oura BLE debug screen (admin) hanging forever on \"Checking native plugin\" instead of loading.",
    ],
  },
  {
    version: "1.116.0",
    date: "2026-07-07",
    changes: [
      "Direct-BLE Oura debug screen (admin): connect to the ring natively over Bluetooth, see live data and connection metrics. Requires an APK rebuild; web shows an unavailable state.",
    ],
  },
  {
    version: "1.115.5",
    date: "2026-07-06",
    changes: [
      "Admin time audit: added a monitoring baseline date, so sessions from before your timing habits were dialed in can be excluded from both the audit review and planning averages.",
    ],
  },
  {
    version: "1.115.4",
    date: "2026-07-06",
    changes: [
      "Admin time audit: an implausibly long warmup (over 15 min) is now capped in the reported bucket, with the excess rolled into unaccounted time and flagged for review alongside runaway sets/rests and excessive unaccounted time.",
    ],
  },
  {
    version: "1.115.3",
    date: "2026-07-06",
    changes: [
      "Fixed: activity logs saved while offline could silently lose their calories-burned value once synced.",
      "Fixed food-log edits and deletes sometimes not appearing on other devices after syncing.",
    ],
  },
  {
    version: "1.115.2",
    date: "2026-07-06",
    changes: [
      "Fixed: resolving an injury (or any partial edit) could silently erase its notes. Editing an injury's resolved date now leaves the rest of the entry untouched.",
      "Fixed offline supplement/injury edits and logs sometimes not appearing on other devices after syncing.",
    ],
  },
  {
    version: "1.115.1",
    date: "2026-07-06",
    changes: [
      "The AI chat can now answer six new kinds of questions: sleep/HRV vs. training performance correlation, best day of the week to train, which exercises have plateaued, progress vs. last month/quarter, overtraining risk (ACWR), and all-time milestones.",
    ],
  },
  {
    version: "1.114.2",
    date: "2026-07-06",
    changes: [
      "The recommended-workout card's \"last time\" average reps now rounds down instead of to nearest, so it never shows a rep count higher than all but one of your sets actually hit.",
    ],
  },
  {
    version: "1.114.1",
    date: "2026-07-06",
    changes: [
      "Fixed the weekly AI recap to cover this week so far (Monday through today) instead of the prior fully-elapsed week.",
    ],
  },
  {
    version: "1.114.0",
    date: "2026-07-06",
    changes: [
      "Added an \"End of Day Review\" on Home — a short AI check-in on today's training, nutrition, and morning check-in, plus a training-load comparison chart when you've logged a session.",
    ],
  },
  {
    version: "1.113.1",
    date: "2026-07-06",
    changes: [
      "Added a Day & Week Review Reminders toggle (Profile → Preferences) — an evening wind-down nudge before bed and a weekly recap reminder on Sunday (Android app only).",
    ],
  },
  {
    version: "1.113.0",
    date: "2026-07-06",
    changes: [
      "Added an AI-generated \"Session recap\" to the workout Done screen — tap Generate for a short review of the session you just finished.",
      "Rest days now show recovery guidance (readiness-based suggestions) instead of just a blank day.",
      "Added body measurement tracking (waist, chest, arm, thigh, hip, neck) as optional widgets on the Overview screen.",
    ],
  },
  {
    version: "1.112.0",
    date: "2026-07-06",
    changes: [
      "The AI chat now proactively connects training, sleep/HRV/readiness, and nutrition instead of only answering from whichever single domain the question named.",
      "Replaced the always-visible Weekly AI Summary card (on Health, Stats, and Overview) with a one-time \"Your week in review\" notification on Home, recapping the week that just ended — it shows once and stays dismissed.",
    ],
  },
  {
    version: "1.111.0",
    date: "2026-07-06",
    changes: [
      "Added \"Export my data\" to Profile — download your full training, nutrition, and health history as a single file.",
    ],
  },
  {
    version: "1.110.0",
    date: "2026-07-06",
    changes: [
      "Added an Update Available banner to the Profile screen (Android app only) that links straight to the latest APK.",
      "Push notifications now have a \"Send test\" button to confirm they're working.",
      "New admin tool: an Errors tab shows recent client and server errors — previously invisible, now surfaced instead of silently failing.",
    ],
  },
  {
    version: "1.109.0",
    date: "2026-07-06",
    changes: [
      "The sleep detail view now shows average heart rate, restless periods, and a bedtime tip from your Oura Ring.",
      "Added a \"last synced\" indicator to the Oura Ring connection settings.",
    ],
  },
  {
    version: "1.108.0",
    date: "2026-07-05",
    changes: [
      "Stats, Overview, Workout Select, and \"Why this session?\" now each get their own themed wallpaper instead of sharing the sky/weather background.",
    ],
  },
  {
    version: "1.107.1",
    date: "2026-07-05",
    changes: [
      "Renamed the daily energy/soreness check-in to \"Exercise Readiness\" to make it clearer what it's for.",
    ],
  },
  {
    version: "1.107.0",
    date: "2026-07-05",
    changes: [
      "The Health calendar day-detail now lets you edit or delete an entire logged session, not just individual exercises.",
    ],
  },
  {
    version: "1.106.2",
    date: "2026-07-05",
    changes: [
      "\"Why this?\" now opens instantly with no double-computed recommendation, clears the status bar and gesture bar properly, and leads with the plain-language AI explanation before the raw signals.",
    ],
  },
  {
    version: "1.106.1",
    date: "2026-07-05",
    changes: [
      "Fixed the AI chat assistant claiming a completed workout hadn't happened yet — the weekly schedule it reads collapsed to a single day every Sunday (a locale bug), and it now marks completed days explicitly so the assistant can't mistake logged data for a still-pending session.",
      "Redesigned the sleep hypnogram to match Oura's look — a single continuous stepped ribbon instead of disconnected rounded bars, with an Oura-style blue colour ramp instead of the old grey/purple mix.",
    ],
  },
  {
    version: "1.106.0",
    date: "2026-07-05",
    changes: [
      "Opening the app now triggers a throttled background Oura sync (once per 6 hours), so your morning sleep and readiness data appears without visiting Health or tapping refresh.",
    ],
  },
  {
    version: "1.105.11",
    date: "2026-07-05",
    changes: [
      "UI polish batch: fixed oversized tap targets on the strength trend pager and profile avatar badge, removed a skeleton flash on the Health training tab, matched the morning check-in dial colours/labels to the evening version, made the workout calendar's per-exercise summary a single compact line, reordered the Log Food tiles and made Saved Meals its own tile, and added a \"Recommended today\" badge to the workout carousel.",
    ],
  },
  {
    version: "1.105.10",
    date: "2026-07-05",
    changes: [
      "Fixed the Home/Health Heart-Rate Today chart missing its overnight sleep band; it now draws from the actual sleep-session time.",
    ],
  },
  {
    version: "1.105.9",
    date: "2026-07-05",
    changes: [
      "Fixed a past workout's heart-rate recovery data showing \"No HR data\" forever on the Health calendar — expanding a session now re-checks Oura instead of relying on a sync that may have been missed.",
    ],
  },
  {
    version: "1.105.8",
    date: "2026-07-05",
    changes: [
      "Fixed logging a saved meal showing the calorie/macro total for a moment then reverting to zero — the total now updates instantly and stays correct.",
    ],
  },
  {
    version: "1.105.7",
    date: "2026-07-05",
    changes: [
      "Fixed the warm-up ramp-up timer shown before every set: barbell lifts now get the full 4:00 (was showing the same 2:00 as a machine exercise), and minimizing the app mid-ramp no longer resets its progress.",
    ],
  },
  {
    version: "1.105.6",
    date: "2026-07-05",
    changes: [
      "Hardened a handful of API routes: closed an Oura-account enumeration gap, validated Health Connect data before saving it, and gave a few write routes proper rate limits and error handling.",
    ],
  },
  {
    version: "1.105.5",
    date: "2026-07-05",
    changes: [
      "Smoother workout screen: weight-dial and RPE taps no longer stutter, the count-up numbers on the done screen animate correctly, and killing the app mid-activity no longer restores a stale done screen.",
    ],
  },
  {
    version: "1.105.4",
    date: "2026-07-05",
    changes: [
      "Fixed a few workout-timing data-quality issues: superset transition times no longer go negative, the AI's set-duration signal ignores tracking-error outliers, and a stranded-offline workout no longer loses its per-set timing on rebuild.",
    ],
  },
  {
    version: "1.105.3",
    date: "2026-07-05",
    changes: [
      "Fixed superset rest timing recording as 0 for every switched-back set, and editing a logged exercise's weight/reps no longer wipes its recorded timing or RPE.",
    ],
  },
  {
    version: "1.105.2",
    date: "2026-07-05",
    changes: [
      "AI-prescribed workouts no longer drop or duplicate exercises silently, and a dropped exercise that needed a deload now still gets it.",
    ],
  },
  {
    version: "1.105.1",
    date: "2026-07-05",
    changes: [
      "Fixed bodyweight exercises (like pull-ups) the AI drops from its prescription showing raw, un-rescaled rep targets instead of a rep-max-based target.",
    ],
  },
  {
    version: "1.105.0",
    date: "2026-07-05",
    changes: [
      "Light mode: fixed muddy dark skies behind the Readiness/Activity health heroes and a broken sleep-moon icon, invisible heart-rate chart lines, unreadable end-of-day wellness scales, and a dark-screen flash when opening health detail pages.",
      "Unified the protein/carbs/fat colour scheme across Home, Nutrition, and meal cards so the same macro is always the same colour.",
      "Replaced emoji icons with consistent Lucide icons across chat, health, nutrition, and workout screens.",
      "Fixed the sleep-stage hypnogram's hour labels sometimes misaligning with the sleep-stage ribbon on merged Samsung Health + Oura nights.",
    ],
  },
  {
    version: "1.104.10",
    date: "2026-07-05",
    changes: [
      "Fixed the AI chat button being hidden under the bottom navigation bar, the chat history drawer's header/footer touching the status and gesture bars, and several bottom sheets having doubled or missing bottom padding on-device.",
    ],
  },
  {
    version: "1.104.9",
    date: "2026-07-05",
    changes: [
      "Fixed your training load (ACWR) sometimes showing a different number and status on Home than on the Health screen for the same day — they now always agree.",
    ],
  },
  {
    version: "1.104.8",
    date: "2026-07-05",
    changes: [
      "Fixed AI-prescribed rep targets for bodyweight exercises (like pull-ups) being silently overwritten and flattened to 1 rep per set on AI Dynamic Periodization programs.",
    ],
  },
  {
    version: "1.104.7",
    date: "2026-07-05",
    changes: [
      "Fixed a bug where the rest time between exercises was never recorded — it was silently dropped for every exercise after the first, on every workout, since the feature first shipped.",
    ],
  },
  {
    version: "1.104.6",
    date: "2026-07-05",
    changes: [
      "AI workout recommendations now weigh each muscle group's own weekly training target — not just whether an exercise is a warm-up or an accessory — when trimming sets to fit your session's time budget. Also fixed an occasional error that could stop a recommendation from generating at all.",
    ],
  },
  {
    version: "1.104.5",
    date: "2026-07-05",
    changes: [
      "Deleting a food log, activity, supplement, or injury now actually propagates to your other devices instead of the deleted item silently reappearing.",
    ],
  },
  {
    version: "1.104.4",
    date: "2026-07-05",
    changes: [
      "A run or ride recorded on-device now keeps its full route, pace, and elevation data instead of losing it on save; logging a single body metric (like weight) no longer wipes out the rest of the day's numbers; logging a saved meal now shows up immediately even if its ingredients weren't already cached.",
    ],
  },
  {
    version: "1.104.3",
    date: "2026-07-05",
    changes: [
      "Finishing a workout with no signal now still marks it complete on your phone and finishes syncing once you're back online, instead of silently never completing.",
    ],
  },
  {
    version: "1.104.2",
    date: "2026-07-05",
    changes: [
      "Hardened offline sync: a stuck or rejected sync request no longer blocks every other queued change behind it, and cross-device syncing no longer has any path for one account's data to be written into another's.",
    ],
  },
  {
    version: "1.104.1",
    date: "2026-07-04",
    changes: [
      "Fixed a crash opening Stats right after Health, and several places where the app could briefly show yesterday's numbers or a stale exercise list after editing a program.",
    ],
  },
  {
    version: "1.104.0",
    date: "2026-07-04",
    changes: [
      "Supersets and circuits: exercises linked in your program builder now alternate during a workout — log a set of one, then the other, with rest and per-exercise summaries handled automatically.",
    ],
  },
  {
    version: "1.103.0",
    date: "2026-07-04",
    changes: [
      "Added \"Your Year\" — a shareable year-in-review under More → Your Year showing your total volume, session streak, most-trained exercise, personal records, and a monthly training bar chart.",
    ],
  },
  {
    version: "1.102.0",
    date: "2026-07-04",
    changes: [
      "When an active injury affects the exercise you're on, you can now tap Swap to pick a safe alternative that avoids the injured muscle, or skip the exercise for today — the change only applies to this workout, your program stays the same.",
    ],
  },
  {
    version: "1.101.0",
    date: "2026-07-04",
    changes: [
      "Nutrition now offers a weekly calorie nudge when your weight trend diverges from your fitness goal — apply it in one tap or dismiss it for the week.",
    ],
  },
  {
    version: "1.100.0",
    date: "2026-07-04",
    changes: [
      "Training Load now shows monotony and strain (Foster) alongside ACWR, flagging monotonous training patterns ACWR alone can miss.",
      "Nutrition now shows a Logging Adherence card — the share of the last 7/28 days you logged every required meal.",
      "Sleep now shows a Sleep Consistency card — how much your bedtime varies night to night, cross-checked against Oura's own sleep regularity score.",
      "Weekly muscle sets can now be tapped to reveal a 6-week tonnage trend sparkline for that muscle.",
      "The Body Weight card now shows whether your rate of change is on track, too slow, too fast, or trending the wrong way relative to your goal.",
    ],
  },
  {
    version: "1.99.0",
    date: "2026-07-04",
    changes: [
      "Health, Nutrition, and More/Profile now have their own themed background scene (dark and light variants) instead of sharing Home's time-of-day sky — enable it under More → Dynamic background.",
    ],
  },
  {
    version: "1.98.2",
    date: "2026-07-04",
    changes: [
      "\"Log Activity\" on the workout screen is now easier to spot with a filled button and icon.",
      "Opening a workout session no longer shows a loading spinner when its data was already prefetched.",
      "Exercise cards on the pre-workout screen now show a single representative set and estimated 1RM instead of a long list of every set.",
      "Removed the underline under the Home greeting header.",
    ],
  },
  {
    version: "1.98.1",
    date: "2026-07-04",
    changes: [
      "Content on Home, Health, Nutrition, More, Workout, and Admin no longer butts flush against the bottom navigation bar — added breathing room to clear the nav (and the elevated Workout button) on every screen.",
    ],
  },
  {
    version: "1.98.0",
    date: "2026-07-04",
    changes: [
      "Redesigned the sleep-stage hypnogram as a filled, connected ribbon (matching Oura's style) instead of thin floating bars, and added a large version to the Sleep detail page showing your latest night's stages, estimated sleep cycles, and per-stage totals.",
    ],
  },
  {
    version: "1.97.1",
    date: "2026-07-04",
    changes: [
      "Fixed the Home heart-rate chart shading phantom \"Sleep\" bands over daytime stillness — only real overnight sleep is shaded now.",
      "The rest/deload offer now appears after 3 straight training days instead of 4.",
      "Fixed Session Duration and Wear Time trend charts rendering as solid black.",
      "Sped up the Training Load (ACWR) card by trimming an unused database query.",
    ],
  },
  {
    version: "1.97.0",
    date: "2026-07-04",
    changes: [
      "Fixed the Readiness, Sleep, Activity, and Heart Rate detail pages showing illegible white text in light mode — they now use a properly lightened palette and dark text when your device is in light mode.",
    ],
  },
  {
    version: "1.96.0",
    date: "2026-07-04",
    changes: [
      "Added Protein per kg Bodyweight, Steps, and Water trend charts to Health → Body.",
    ],
  },
  {
    version: "1.95.0",
    date: "2026-07-04",
    changes: [
      "Added an HRV vs Baseline card on Health → Body, showing how your recent recovery signal compares to your personal 28-day baseline.",
    ],
  },
  {
    version: "1.94.0",
    date: "2026-07-04",
    changes: [
      "Exercise stats now show an RPE trend chart, so you can see whether recent sets have felt harder or easier than expected.",
    ],
  },
  {
    version: "1.93.0",
    date: "2026-07-04",
    changes: [
      "Added Session Duration and Workout Density trend charts to Health → Training, tracking training efficiency over the last 14 days.",
    ],
  },
  {
    version: "1.92.0",
    date: "2026-07-04",
    changes: [
      "Readiness, HRV, and RHR now flag days where your ring wasn't worn enough hours for a confident reading, and exclude those days from baseline calculations.",
      "Added a 14-day ring wear-time trend chart to the Health screen.",
    ],
  },
  {
    version: "1.91.0",
    date: "2026-07-04",
    changes: [
      "Tapping a nav tab or a home card now smoothly transitions instead of hard-cutting.",
      "Home and Health content fades in as it loads instead of popping in.",
      "The Friends tab crossfades between Activity and Leaderboard.",
      "More numbers count up on load: readiness/sleep/activity detail scores and your weekly session/set totals.",
    ],
  },
  {
    version: "1.90.0",
    date: "2026-07-04",
    changes: [
      "Edge-swipe left or right anywhere to jump between Home, Health, Workout, Nutrition, and More.",
      "Swipe between days on the Nutrition screen and between months on the training calendar.",
      "Readiness score and workout volume now count up instead of popping in instantly.",
      "Food-log items animate in and out when added or removed.",
      "All animations now fully respect your device's \"Remove animations\" / reduced-motion setting.",
    ],
  },
  {
    version: "1.89.0",
    date: "2026-07-04",
    changes: [
      "Added haptic feedback to pull-to-sync, food logging, mood check-ins, new personal records, and bottom-nav taps.",
      "Collapsible sections (achievements, settings) now animate open/closed instead of snapping.",
      "Smoother, more reliable progress-bar and macro-ring animations on Samsung devices.",
    ],
  },
  {
    version: "1.88.9",
    date: "2026-07-04",
    changes: [
      "Faster loading on chat, nutrition, home overview, and the active workout screen — heavy chart/markdown/drag-and-drop code now only downloads when you actually open those screens.",
    ],
  },
  {
    version: "1.88.8",
    date: "2026-07-04",
    changes: [
      "Workout screen render performance — set logging, RPE, and Home cards update faster and with less jank.",
    ],
  },
  {
    version: "1.88.7",
    date: "2026-07-04",
    changes: [
      "Deploys now always land on your device automatically — the app's offline cache refreshes on every update instead of occasionally needing a manual cache-clear.",
    ],
  },
  {
    version: "1.88.6",
    date: "2026-07-04",
    changes: [
      "Bottom sheets, the workout flow, and full-screen pages now consistently clear the gesture bar and bottom nav — every screen shares one safe-area formula instead of each hand-rolling its own.",
    ],
  },
  {
    version: "1.88.5",
    date: "2026-07-04",
    changes: [
      "Home screen no longer double-fetches readiness, body battery, training load, muscle recovery, and heart-rate data on load.",
      "A dead network connection now backs off instead of retrying the sync pull on every screen you open.",
    ],
  },
  {
    version: "1.88.4",
    date: "2026-07-04",
    changes: [
      "Exercise history now shows your true last 20 logs for a lift, no longer artificially capped to the last 90 days.",
      "Several health and workout screens load faster — exercise history, muscle recovery, weekly muscle sets, strength trend, sleep/performance correlation, and a few others now respond from cache more often.",
      "The admin badge no longer makes a doomed request for non-admin accounts.",
    ],
  },
  {
    version: "1.88.3",
    date: "2026-07-04",
    changes: [
      "Logging, editing, or deleting a food entry now updates your calorie/macro tiles and weekly chart instantly — no more waiting on cache expiry to see the change.",
      "Readiness, body battery, training load, and other 'today' cards no longer briefly flash yesterday's numbers right after midnight.",
    ],
  },
  {
    version: "1.88.2",
    date: "2026-07-04",
    changes: [
      "Home now shows a completed workout instantly instead of briefly re-showing the pre-workout recommendation.",
      "The workout done screen no longer waits on a live Oura sync before showing your results — heart-rate recovery data loads on tap instead.",
      "Logging a multi-ingredient meal is faster — new food items save in parallel instead of one at a time.",
      "Saving a body metric, mood check-in, or deleting a workout entry now gives instant feedback instead of waiting on the network round-trip.",
    ],
  },
  {
    version: "1.88.1",
    date: "2026-07-04",
    changes: [
      "Home and Timeline workout cards no longer repeat the full exercise-name list — just duration, sets, and exercise count.",
      "The Activity score ring now shows a distinct colored segment for the training-boost portion of the score, alongside the existing text banner.",
      "The End of Day reminder now fires exactly 30 minutes before your estimated bedtime, computed to the minute instead of rounded to the hour.",
      "End of Day review's wellness scales are now colored, benchmarked sliders (one color per metric) instead of plain toggle buttons, on a themed night-gradient background.",
    ],
  },
  {
    version: "1.88.0",
    date: "2026-07-03",
    changes: [
      "Per-exercise deload: when your check-in reports sore muscles that affect only part of a session, just those exercises drop to deload weights — tap the amber chip to see why or lift full weights anyway. Mostly-sore sessions still get a whole-session deload offer. Deloaded sets never count toward personal records.",
    ],
  },
  {
    version: "1.87.1",
    date: "2026-07-03",
    changes: [
      "Fixed: the Health > Progress Trends card could show stale data after logging session effort, a morning check-in, or an End of Day review until the cache expired.",
      "Fixed: deleting a middle set in the progression-style editor could make the remaining sets show the wrong values.",
    ],
  },
  {
    version: "1.87.0",
    date: "2026-07-03",
    changes: [
      "Session time estimates are now equipment-aware: barbell exercises get a realistic 4-minute setup/loading allowance vs 2 minutes for machines/dumbbells/cables and 1 minute for bodyweight moves, so AI-planned and AI-generated sessions fit your time budget more accurately.",
      "The app now records when your warmup ends, separating warmup time from the first working set in session timing.",
      "New admin tool: a workout time audit showing where each session's time actually went (warmup, sets, rest, transitions) by exercise and equipment type.",
    ],
  },
  {
    version: "1.86.0",
    date: "2026-07-03",
    changes: [
      "Buttons and tap targets are bigger and easier to hit throughout the app, and low-contrast text in the workout screen is easier to read.",
      "Health, Nutrition, More and Home now share the same header layout for a more consistent look.",
      "Logging a body-weight or step count now shows an inline error and disables Save for invalid values, instead of only failing silently after tapping Save.",
      "Back buttons on Health detail pages (Sleep, Readiness, Activity, Heart Rate) now return you to wherever you came from, instead of always jumping to the Health tab.",
      "If a screen ever crashes, you'll now see a friendly retry screen instead of a blank white page.",
      "Home shows a loading skeleton instead of a blank screen on a very first app open.",
      "Fixed a gap where tapping the Workout tab's button mid-set could exit an active workout without asking to confirm.",
      "Removed an old unused workout-mockup preview page and legacy chat widget.",
    ],
  },
  {
    version: "1.85.0",
    date: "2026-07-03",
    changes: [
      "New: the sleep detail sheet now shows a true stepped hypnogram (stage-by-stage timeline) instead of a flat color strip.",
      "New: the muscle heatmap on Health > Training tints each muscle by how many sets you've logged this week toward its target.",
      "New: the strength trend card projects your 1RM 30 days out and flags a \"Plateau\" when a lift has been flat for 3+ weeks — AI training recommendations now factor this in too.",
      "Workout timer ring and picture-in-picture view now give every set beyond the third its own distinct color instead of repeating amber/green/violet.",
      "Consolidated four separate sparkline chart implementations into one shared component and unified score-color thresholds across Health detail pages — no visible change, fewer places for these to drift out of sync.",
    ],
  },
  {
    version: "1.84.0",
    date: "2026-07-03",
    changes: [
      "New: a Trends card on Health > Progress — five swipeable correlation views (recovery calibration, session effort, rest discipline, recovery vs strength, meals vs sleep) surfacing patterns from your existing workout, sleep, HRV and meal-timing data.",
    ],
  },
  {
    version: "1.83.0",
    date: "2026-07-03",
    changes: [
      "Fixed a bug where certain back/navigation actions during a workout could leave the session without ever asking to confirm — every path (including the Android back button) now shows a \"Leave workout?\" prompt before discarding anything.",
      "Barbell exercises now only let you adjust weight in 2.5kg steps (matching how plates actually load in pairs) — other equipment keeps the finer 1.25kg steps.",
      "Reopening the app mid-workout now shows a \"Continue Workout\" option that picks up exactly where you left off, instead of forcing a one-off re-log that broke the normal flow between exercises.",
      "AI training recommendations now take an active injury in today's session into account, and factor in your SpO2 trend alongside sleep and HRV.",
    ],
  },
  {
    version: "1.82.0",
    date: "2026-07-03",
    changes: [
      "New: a one-tap session effort (RPE) prompt on the workout done screen — rate how hard the session felt from 1 (easy) to 10 (max effort), captured for future rest-adherence and training-load trends.",
    ],
  },
  {
    version: "1.81.0",
    date: "2026-07-02",
    changes: [
      "Oura sync now captures caffeine/alcohol/illness tags, breathing/meditation/nap sessions, and rest-mode periods — all now visible on the Home day timeline; also fills in the breathing disturbance index from your SpO2 data.",
    ],
  },
  {
    version: "1.80.1",
    date: "2026-07-02",
    changes: [
      "Fix: passive walk/run detection now tells you when it can't see your location — most commonly because Android's location permission is set to \"only while using the app\" instead of \"all the time\", which silently blocked every background detection attempt. A new card on the Profile screen flags this and links straight to the fix.",
    ],
  },
  {
    version: "1.80.0",
    date: "2026-07-02",
    changes: [
      "New morning check-in: a quick 5-scale wellness prompt (wake mood, recovery, motivation, sleep quality, soreness) on your first app open of the day, pre-filled from your Oura readiness and sleep score, and now factored into AI-dynamic training recommendations.",
    ],
  },
  {
    version: "1.79.0",
    date: "2026-07-02",
    changes: [
      "AI upgrade: chat can now pull your real workout, recovery, nutrition and readiness data on demand and knows your Oura/sleep/check-in state; weekly summary and \"why this session\" load instantly after first generation; program/nutrition AI responses are schema-validated; interrupted AI answers now say so instead of stopping mid-sentence.",
    ],
  },
  {
    version: "1.78.0",
    date: "2026-07-02",
    changes: [
      "Security hardening: PKCE-bound mobile sign-in, durable rate limits, Oura OAuth CSRF protection, enforced CSP, stricter input validation.",
    ],
  },
  {
    version: "1.77.0",
    date: "2026-07-02",
    changes: [
      "1RM estimates are more accurate: weighted, bodyweight, and edited-set logs now share one estimator with a proper AMRAP-scaled average and a sane ceiling on very high rep counts, instead of drifting between slightly different formulas.",
      "AI-dynamic programs now compute your acute:chronic training load (ACWR) from your real weekly volume across every session type, instead of a rough count scoped to one session — fewer false 'ease off' signals early in a program.",
      "Prescription confidence is now computed the same way the app uses to decide whether to auto-apply a session, instead of trusting the AI's own self-reported number.",
      "Emergency deloads are now offered, not forced: generating a recommendation no longer silently resets your phase — it only takes effect once you accept it.",
      "Phase transitions now have upper limits at every stage (not just accumulation), so the AI can't leave you stuck in a heavy intensification or peak block indefinitely.",
      "The AI and the app's own fatigue adjustments no longer both cut your working weight for the same reason — the AI is now told to prescribe a neutral load and let auto-adjustments react to how you actually perform.",
      "Weekly volume targets per muscle group now use one consistent naming scheme app-wide (heatmap, program setup, and AI prescriptions all agree), and each muscle has a minimum/maximum weekly volume band instead of one fixed number.",
      "Muscle recovery time on the heatmap now scales with how much you trained that muscle, instead of assuming every session takes the same time to recover from.",
    ],
  },
  {
    version: "1.76.0",
    date: "2026-07-02",
    changes: [
      "Offline sync is more resilient: a single failed food/workout/mood log can no longer strand every other log from that day in the queue, retries now back off and give up after 5 attempts instead of retrying forever, and a new sync status card (More tab) shows anything that failed to sync with Retry/Discard buttons.",
      "Faster repeat visits across the app — Home, Nutrition, Health, and More screens now paint from cache instantly on a second visit instead of showing a loading spinner while they refetch.",
      "Friends feed, leaderboard, and supplements now load instantly and stay in sync after adds/removes/toggles.",
      "Avatars and exercise thumbnails render sharper and load faster (AVIF/WebP via next/image) across Profile, Friends, and the workout builder.",
      "Smoother workout screen — the per-second timer no longer causes the whole screen to redraw every second.",
    ],
  },
  {
    version: "1.75.0",
    date: "2026-07-01",
    changes: [
      "New End of Day review. The end-of-night prompt is now a proper wrap-up: your day's calories and macros, a Body Battery reading, per-meal boxes to quickly backfill anything you forgot to log, a few one-tap 1–5 check-in scales (tiredness, mental drain, movement, hydration, late/heavy meal) that open pre-filled from your data so you can just glance and save, a sore-muscle picker, and a free-text journal. It's all saved on-device first, and over time this is the data that'll teach the app what actually leaves you drained. Open it from the moon button on the Nutrition tab or the end-of-day reminder.",
    ],
  },
  {
    version: "1.74.5",
    date: "2026-07-01",
    changes: [
      "Fix: the on-device database is now self-healing if an app update ever fails partway through. Previously, if a database upgrade hit an error mid-way, the whole on-device store could be left dead — every screen that reads from it (food, activity, sleep, mood) would come up empty until the app was reinstalled. Now, if an upgrade fails, the app reopens the database as-is and repairs any missing tables or columns on the spot, so your data keeps rendering instead of vanishing.",
    ],
  },
  {
    version: "1.74.4",
    date: "2026-07-01",
    changes: [
      "Fix: logged food no longer disappears when you reload the Nutrition page. The page had started reading food only from the on-device database, so if that database hit any hiccup the list came up empty and your food looked like it vanished — even though it was saved. The page now always falls back to your saved server copy when you're online, with the on-device copy used as a fast/offline layer on top.",
    ],
  },
  {
    version: "1.74.3",
    date: "2026-07-01",
    changes: [
      "Fix: automatic walk/run detection was holding GPS on 24/7 in the background, which drained the battery fast. It now keeps GPS off until the phone's motion sensor detects you've actually started moving, runs GPS only for the walk/run, then shuts it off again when you stop. Detection is unchanged — it just costs far less battery. (Requires an Android app rebuild to take effect.)",
    ],
  },
  {
    version: "1.74.2",
    date: "2026-07-01",
    changes: [
      "Bodyweight exercises (pull-ups, dips, etc.) now progress on reps instead of your body weight. Your first session is an AMRAP to set a rep max; after that each set is prescribed as a percentage of that max, and the summary shows a \"Rep Max\" in reps rather than a body-weight-inflated 1RM. Changing your weigh-in no longer moves the number, and adding weight (weighted pull-ups / assisted dips) still counts.",
      "New live readout under the rest timer shows your running average weight × reps and projected 1RM for the session so far, colour-coded green/red against your previous 1RM — so you can see after each set whether you're on track to beat it, even by one rep.",
      "Screen headers now clear the status bar with a bit of breathing room instead of sitting flush against it.",
      "Fix: the 1RM trend charts on the exercise ready screen and the set summary no longer clip the top value label when your estimate is trending up.",
    ],
  },
  {
    version: "1.74.1",
    date: "2026-07-01",
    changes: [
      "Fix: steps from a treadmill session now count toward your daily and weekly step totals (and the steps goal). They were being recorded against the activity but left out of the day/week totals, which only counted pedometer/Health Connect steps.",
    ],
  },
  {
    version: "1.74.0",
    date: "2026-07-01",
    changes: [
      "Scanned meals now log as their components. When AI breaks a meal into ingredients (e.g. pulled beef + bao buns + potatoes + pear), each one is saved as its own entry with its own macros — so you can edit or delete any part — instead of everything collapsing into a single combined item.",
      "The end-of-night backfill now lists your meals with an AI text box under each one. Instead of a single generic chat, you describe what you had for each meal and it's logged straight to that meal (broken into components too), with a badge showing which meals still have nothing logged.",
      "Fix: logged food no longer silently disappears after changing pages or closing the app. A single malformed queued change could make the whole sync batch fail, stranding every food log queued behind it so it never reached the server — one bad change can no longer block the rest.",
      "Fix: the barcode scanner now loads instead of reporting \"unavailable\".",
      "The Log Food screen is tidier: the Recent and Saved Meals tabs are now swipeable, the redundant \"Add Food\" tab is gone (Manual Entry does the same thing), the logging options fit on screen without scrolling, and the sheet has a lifted background instead of pure black.",
    ],
  },
  {
    version: "1.73.2",
    date: "2026-07-01",
    changes: [
      "Fix: a saved activity (treadmill/walk/run) now shows up on the Training Calendar and home timeline straightaway. It was saving correctly, but the calendar and timeline kept showing their cached copy and only picked up the new activity after a delay — they now refresh the moment you save.",
    ],
  },
  {
    version: "1.73.1",
    date: "2026-07-01",
    changes: [
      "Fix: treadmill sessions no longer try to track your GPS route. A treadmill is stationary, so the phone's GPS was drifting around the neighbourhood and logging a nonsense distance and pace — it's now a clean timer with the distance you enter afterwards.",
      "Fix: a saved activity (walk/run/treadmill) could show a \"saved\" confirmation but never actually appear. If another source — Samsung Health via Health Connect, or Oura — had recorded an activity for the same minute, the sync silently got stuck and the entry never reached the server. Same-minute overlaps now merge instead of vanishing.",
    ],
  },
  {
    version: "1.73.0",
    date: "2026-07-01",
    changes: [
      "Your RPE now shapes progression. When a lift runs harder than its target intensity AND your 1RM is slipping, next session's load eases 5–10% for that exercise — sized by how badly you missed (miss by ~a rep → 5%, miss badly → the full 10%). A hard set on a lift that's still gaining is left alone.",
      "The inverse too: when a lift feels easy and you're beating the target, the engine raises the demand — climbing your target reps up the goal's rep band, then stepping the weight up once you're at the top (RPE-modulated double progression). An earned extra set steals time from lower-value work so it never blows past your session time limit.",
      "Expected RPE is now reps-aware, so an AMRAP or +1 last set reads as on-target instead of falsely flagging as 'too hard'.",
    ],
  },
  {
    version: "1.72.8",
    date: "2026-07-01",
    changes: [
      "Fix: the rest-complete notification now fires on time instead of arriving up to ~30 seconds late. It's scheduled as an exact alarm that isn't deferred while the screen is off or the app is in the background. (Requires an Android app rebuild to take effect.)",
    ],
  },
  {
    version: "1.72.7",
    date: "2026-07-01",
    changes: [
      "Fix: the workout weight dial now steps in 1.25 kg increments to match the prescribed load. Previously it stepped by 2.5 kg, so a prescription like 23.75 kg snapped up to 25 kg on the active set and you couldn't dial it back — now the exact recommended weight is always selectable.",
    ],
  },
  {
    version: "1.72.6",
    date: "2026-07-01",
    changes: [
      "Fix: the last-set push (main lift AMRAP, everything else +1) now shows from your very first session of an AI program — previously it only appeared once the AI had generated its first prescription (from session two), so your opening session's last set didn't pre-fill the extra rep.",
    ],
  },
  {
    version: "1.72.5",
    date: "2026-07-01",
    changes: [
      "The training-goal screen now shows a phase-progression chart for the selected goal — bars for Accumulate → Build → Peak → Deload showing how load climbs and reps drop across the cycle, so you can see the wave before you pick.",
    ],
  },
  {
    version: "1.72.4",
    date: "2026-07-01",
    changes: [
      "Only your main lift now goes AMRAP each session — secondary compounds and accessories take a controlled +1 rep instead of all maxing out, so a session isn't three or four all-out lifts. Your 1RM still climbs across every exercise.",
      "The program builder now asks before discarding — if you back out or dismiss it with a generated program on screen, it confirms first so you don't lose your work.",
    ],
  },
  {
    version: "1.72.3",
    date: "2026-07-01",
    changes: [
      "You can now reorder exercises when building a program — up/down arrows on each exercise let you, say, warm up on a secondary lift before your main one. Each exercise keeps its role (main/compound/accessory); only the order changes.",
      "The exercise-swap list no longer offers single-muscle isolations (curls, pushdowns, lateral raises) as replacements for a main lift, and flags any main slot that's holding an isolation.",
    ],
  },
  {
    version: "1.72.2",
    date: "2026-07-01",
    changes: [
      "The AI builder no longer asks for a rest-day schedule — AI Training picks your session and rest days for you each day, so that step was redundant. (Linear and Phase programs still set a schedule.)",
      "\"Use prior data\" now checks you actually have prior 1RMs for the session's lifts before skipping the baseline — if there's nothing to use, it tells you to run a quick AMRAP baseline instead of starting you off with placeholder weights. (It also now seeds those starting weights correctly.)",
      "The weekly muscle-volume card now shows your progress against your program's own per-muscle targets (and flags under-trained muscles), replacing the duplicate generic card.",
    ],
  },
  {
    version: "1.72.1",
    date: "2026-07-01",
    changes: [
      "Fix: the Health → Training tab no longer shows two near-identical weekly muscle-volume widgets — the duplicate has been removed (your per-muscle targets still guide the AI).",
      "Fix: the home-screen readiness and sleep widgets no longer go blank after creating or switching a program — they now retry a failed load instead of staying empty until you restart the app.",
      "When building an AI program, each exercise now shows the working range it'll train in (e.g. \"72.5–92.5% · 2–8 reps · AI sets each phase\") instead of a single fixed prescription, so it's clear the AI adjusts load and reps by phase rather than locking one number in.",
    ],
  },
  {
    version: "1.72.0",
    date: "2026-06-30",
    changes: [
      "AI Training now actually loads your phase's prescription — the sets, reps and weight on the bar follow the AI's plan for accumulation, intensification and realisation, instead of staying on a fixed setup.",
      "Your last working set now pushes for a little more each session to grow your 1RM: big lifts get an AMRAP set (beat the target), accessories get a +1 rep — and the dial is pre-filled so you don't have to touch your phone.",
      "Every AI session is kept inside the time you've allotted for it — it trims sets to fit, cutting accessories first and never gutting your main lifts.",
      "New \"Why these reps/sets?\" breakdown on the prescription card explains, per exercise, what drove the choice (phase, compound vs accessory, your 1RM trend, the last-set push).",
      "Powerbuilding and Strength + Hypertrophy goals now periodize properly — previously every AI program quietly trained as pure strength regardless of the goal you picked.",
      "AI programs now set weekly per-muscle volume targets at creation, so the engine balances your sets across the week and nothing gets under- or over-trained.",
    ],
  },
  {
    version: "1.71.4",
    date: "2026-06-30",
    changes: [
      "Fix: The AI Periodization session counts now reflect your real workout history — they recompute from your actual logged sessions each time the card loads, so stale or test sessions can no longer leave an inflated count.",
    ],
  },
  {
    version: "1.71.3",
    date: "2026-06-30",
    changes: [
      "Fix: Sleep latency (how long you took to fall asleep) now syncs from Oura and shows on the timeline's \"Fell asleep\" entry — we were reading the wrong field name from Oura, so it had always come through blank.",
    ],
  },
  {
    version: "1.71.2",
    date: "2026-06-30",
    changes: [
      "Fix: Walks and other activities you've recorded now appear on the home timeline — previously it only showed ring-detected walks, so a logged walk was missing.",
      "Fix: Activity durations in the day view no longer show a long decimal (e.g. 37 min, not 37.0335…).",
    ],
  },
  {
    version: "1.71.1",
    date: "2026-06-30",
    changes: [
      "Improvement: The \"Yesterday\" heading on the home timeline now stands out clearly (bold, with a divider line) instead of blending into the cards.",
      "Improvement: Workouts on the timeline now show their start and end time (e.g. 9:06 AM – 10:39 AM), not just the duration.",
      "Improvement: The timeline now lists the exercises you did in each workout, not just the count.",
    ],
  },
  {
    version: "1.71.0",
    date: "2026-06-30",
    changes: [
      "Improvement: Your Activity score now counts the gym sessions you log in the app, not just what your ring detects — lifting barely raises your heart rate, so Oura was under-counting your training. Tap the Activity card to see the breakdown (e.g. \"Oura 62 · +8 training → 70\").",
      "Improvement: The home timeline now shows yesterday too — your wake-up, when you fell asleep (with sleep latency), and any walks/runs or workouts — under a \"Yesterday\" heading.",
      "Improvement: Meals on the timeline now sit at the actual time you logged them when logged within their window, instead of always jumping to the start of the window.",
      "Fix: Deleting a workout now correctly lowers its session count in AI Periodization — the count no longer stays stuck including the deleted session.",
      "Fix: Walk/run auto-detection is stricter now (needs a real distance, pace and duration), so slow pottering around the house no longer gets flagged as a walk to review.",
      "Fix: Your daily step count from Oura now actually saves and shows up on the home screen.",
      "Improvement: The \"Workout detected\" review card now appears on your Home screen instead of buried in the Health tab.",
    ],
  },
  {
    version: "1.70.1",
    date: "2026-06-30",
    changes: [
      "Fix: Your daily mood check-in now saves on the app — previously it silently failed to sync, so the app kept asking for your mood again every time you reopened it.",
    ],
  },
  {
    version: "1.70.0",
    date: "2026-06-30",
    changes: [
      "Improvement: Your program — session tabs, exercise list and per-set targets — now stores on your device and renders even with no connection, so the workout screen still loads offline after a cold start.",
    ],
  },
  {
    version: "1.69.0",
    date: "2026-06-30",
    changes: [
      "Improvement: Your accumulation block no longer runs forever — after 6 accumulation sessions the AI now recommends moving on to the heavier intensification phase.",
      "Improvement: After a deload, the app now prompts you to start a fresh accumulation block, with a one-tap option to build a brand-new program to keep your body adapting.",
      "Improvement: When an AI session prescription is low-confidence, it now explains why (not enough logged sessions, no recent mood/soreness check-in, no 1RM history, program too new, or no sleep/HRV data) and asks you to confirm before applying.",
    ],
  },
  {
    version: "1.68.1",
    date: "2026-06-30",
    changes: [
      "Fix: The home timeline now shows your main night's sleep for the wake-up time instead of occasionally picking a short nap (no more \"woke up 9:14 PM / 0h 12m\").",
      "Fix: Empty or deleted workouts no longer appear on the home timeline or draw a phantom band on the heart-rate chart.",
      "Fix: Activity durations now display as whole minutes (e.g. 37 min, not 37.0335…).",
      "Fix: The back button on the Sleep/Readiness/Activity/Heart-Rate detail pages now clears the status bar instead of hiding behind it.",
      "Fix: The daily check-in no longer reappears after you save it, and choosing \"Rest day\" now sticks instead of glitching back to the prompt.",
      "Improvement: AI Periodization, Muscle Volume This Week, Weekly Volume vs Target, and the muscle-soreness diagram now paint instantly from cache instead of reloading on every open.",
      "Improvement: Health > Progress now shows your best 1RM as the end value in both the Sets and 1RM views — the Sets bar shows your last working set, the 1RM bar shows your current 1RM estimate.",
    ],
  },
  {
    version: "1.68.0",
    date: "2026-06-30",
    changes: [
      "Fix: Starting a workout no longer hangs on an endless loading screen on the last day of a month (a date bug was erroring out that day's session).",
      "Improvement: Workout history, personal records, and Oura data now load from the on-device database — faster, more reliable on a poor connection, and available offline. (The local database had silently never opened on Android; that's now fixed.)",
      "Fix: Deleting a workout now clears it everywhere immediately — home timeline, the heart-rate chart's workout band, and training stats — and no longer leaves an empty 0-exercise session behind.",
      "Improvement: The home Heart Rate card no longer reloads every time you return to the home screen; it now shows instantly from cache.",
      "Improvement: The Oura section on the Health screen paints instantly instead of flashing a loading skeleton on each visit.",
    ],
  },
  {
    version: "1.67.1",
    date: "2026-06-30",
    changes: [
      "Fix: Body Battery now drains from the left so the filled portion always sits on the right of the bar.",
      "Fix: Body Battery no longer flashes/reloads on every screen change — it now shows instantly from cache like the score chips.",
      "Improvement: Expanded Body Battery now explains how it works (opens at readiness, drains with activity, recharges at rest) when today's heart-rate data hasn't synced yet, and labels the charged/drained totals.",
    ],
  },
  {
    version: "1.67.0",
    date: "2026-06-29",
    changes: [
      "New: Body Battery — a Garmin-style energy tank on the home screen, just below the Readiness/HR/Sleep/Activity chips.",
      "New: The battery opens each morning at your readiness score, then recharges during genuine rest and drains during workouts and elevated heart rate through the day.",
      "New: The card is a colour-shifting bar (green when high, amber and red as it drops); tap to expand the wake-to-now energy graph plus how much you charged and drained today.",
    ],
  },
  {
    version: "1.66.0",
    date: "2026-06-29",
    changes: [
      "New: Sleep, Readiness, and Activity detail pages now feature themed hero backgrounds — night sky with crescent moon, sunrise with blue sky and clouds, and dusk mountain silhouette respectively.",
      "New: 14-day trend sparkline charts added to Sleep, Readiness, Activity, and Heart Rate detail pages so score variance is visible at a glance.",
      "Fix: Back button on health detail pages now reliably navigates to the Health tab (was using router.back() which does nothing when landing directly).",
      "Fix: Stress and Recovery times on the Activity page now correctly display in minutes (Oura reports these in seconds).",
      "Fix: AI health insight 429 errors no longer appear in the browser console — rate limits are silently swallowed.",
      "Fix: AI insight rate limit now applies only to actual AI calls; serving a cached insight no longer counts against the quota.",
      "Fix: React hydration mismatch on health detail pages eliminated by moving cache reads out of useState initializers.",
    ],
  },
  {
    version: "1.65.1",
    date: "2026-06-29",
    changes: [
      "Fix: Workouts logged in the app now reliably save to the server and appear on the training calendar — a sync change had been silently dropping them.",
      "Improvement: Backend database hardening to prevent the connection issues that briefly took the app offline (pooled-connection error handling, query and idle-transaction timeouts).",
    ],
  },
  {
    version: "1.65.0",
    date: "2026-06-29",
    changes: [
      "New: 'Why this?' link on the recommended session card — tap to see a full breakdown of why this session was selected.",
      "New: Session explain page shows your overall readiness score as a ring, weighted contributor bars (muscle recovery/balance/freshness), and per-signal cards (Oura readiness, sleep trend, HRV trend, energy level, sore muscles, consecutive training days).",
      "New: Dynamic weight shifting — when Oura readiness is below 60 or your 14-day sleep trend drops below 85%, the scoring shifts to weight muscle recovery more heavily (40%→55%) so fatigued sessions are deprioritised.",
      "New: Energy level now feeds into deload recommendations — 'drained' triggers a strong deload advisory; 'low' bumps any existing recommendation one tier up.",
      "New: HRV warning shown when your 14-day HRV trend falls below 85% of baseline.",
      "New: Ranked alternatives section shows why other sessions scored lower than the recommendation.",
      "New: Streaming AI insight card on the session explain page — Gemini generates a personalised 2-sentence explanation based on your actual signals.",
    ],
  },
  {
    version: "1.64.1",
    date: "2026-06-29",
    changes: [
      "Fix: Saved meals now appear in the meal card immediately after logging — a cache-read race meant the stale food list was served back to the UI before the cache was cleared.",
      "Improvement: Meal card headers now show a P/C/F gram breakdown alongside calories when the meal has logged items.",
    ],
  },
  {
    version: "1.64.0",
    date: "2026-06-29",
    changes: [
      "Improvement: Workout ready screen now shows session timer, prominent working weight card, and a segmented 2-minute warmup timer (W1/W2/W3) — no intermediate screen before sets start.",
      "Fix: Rest timer now continues past zero in red overtime mode (+N seconds) so you can see exactly how long you over-rested.",
      "Fix: Working weights on the ready screen now correctly auto-scale from your estimated 1RM — no more 60 kg default when the weight should be higher.",
      "Fix: Workout summary and done screens now respect iOS/Android safe area insets — no content clipped by the status bar.",
      "Improvement: Warmup screen has a 10-minute progress bar and compact muscle heatmap so everything fits on one screen.",
      "Fix: 1RM estimation now averages per-set estimates instead of taking the max — a strong last set nudges progression smoothly rather than spiking it.",
    ],
  },
  {
    version: "1.63.0",
    date: "2026-06-28",
    changes: [
      "Fix: Synced biometric and program data (body metrics, sleep, mood, programs) now immediately refreshes the home screen — stale data after background sync is eliminated.",
      "Improvement: Health > Body tab no longer duplicates Readiness/Activity/Sleep contributor breakdowns — each section now links to its dedicated detail page instead.",
      "Refactor: Home screen card widgets extracted into focused components (HomeCardWidget, MiniSparkline, EarlyDeloadCard, GoalsCheckinCard) with React.memo to reduce unnecessary re-renders.",
    ],
  },
  {
    version: "1.62.1",
    date: "2026-06-28",
    changes: [
      "Fix: Day timeline wakeup time now shows when you actually fell asleep (Oura onset) rather than when you got into bed (Samsung Health in-bed time). No more 8:10 PM 'wakeup' on the home screen.",
    ],
  },
  {
    version: "1.62.0",
    date: "2026-06-28",
    changes: [
      "New: Voice logging — tap the microphone button on an active set card and say your reps and weight (e.g. '80kg 5 reps', '5 by 80', or just '5 reps'). Works on Chrome and Samsung Internet. Gracefully hidden on browsers without Web Speech API support.",
      "New: Push notifications infrastructure — subscribe via Profile → Preferences → Push Notifications. The app can now send web push notifications to your device even when the browser is closed. Requires VAPID keys configured on the server.",
      "New: Exercise ID foreign key added to exercise logs, personal records, and session exercises — enables correct cross-session exercise deduplication and faster indexed lookups (migration 099).",
      "Fix: AI periodization baseline 'Baseline needed' no longer stays stuck — tap 'Use prior data →' to use existing personal records as baseline without repeating AMRAP tests.",
    ],
  },
  {
    version: "1.61.0",
    date: "2026-06-26",
    changes: [
      "New: Activity detail sheet now shows a heart rate chart for the activity window — fetches per-minute HR from Oura ring data for the exact start/end time of the activity.",
      "New: Daily check-in redesigned into 3 clear sections: Energy, Sore Muscles, and Issues.",
      "New: Energy level auto-defaults from Oura readiness score on check-in open (≥80→Good, 60–79→OK, 40–59→Low, <40→Drained). You can still override it freely.",
      "New: Sore muscles section is always visible and grouped by body region — Upper Body (Chest, Back, Shoulders, Biceps, Triceps), Lower Body (Quads, Hamstrings, Glutes, Calves), Core.",
      "Fix: 'Tight back' removed from Issues — select Back in sore muscles instead.",
      "Fix: Issues section cleaned up to: Stiff/Tight, Heavy Legs, Joint Pain, Sick/Unwell, Low Motivation.",
      "Fix: Sleep quality question removed from check-in — Oura already tracks this.",
      "Fix: Mood check-in no longer resets after tab-switch.",
    ],
  },
  {
    version: "1.60.3",
    date: "2026-06-25",
    changes: [
      "Fix: GPS auto-detect no longer logs train or bus rides as exercise — individual GPS segment speeds between stops exceed 8 m/s (28.8 km/h); if more than 10% of segments are that fast the session is discarded as motorised transport.",
      "New: Health tab navigation is now a full slide carousel — swiping left/right moves the panel in real time under your finger rather than jumping instantly. Overdraging past the first or last tab has gentle resistance.",
    ],
  },
  {
    version: "1.60.2",
    date: "2026-06-24",
    changes: [
      "Fix: Pull-to-sync is harder to trigger accidentally — indicator threshold raised from 72px to 100px and direction-lock threshold raised from 20px to 36px, requiring a clearer intentional downward gesture.",
      "Fix: Health > Training load section no longer shows a skeleton on every tab open — seeds from cache on first paint.",
      "New: Swipe left/right on the Health screen cycles through Body / Training / Progress tabs.",
      "Fix: Home screen Deload, Rest, and Full action buttons and the rest-day card now use Lucide icons instead of emojis.",
      "Fix: Auto-detect exercise now discards sessions with average speed above 27 km/h — car drives no longer appear as detected walks or runs.",
      "Fix: Activity distance in the history card is now rounded to 2 decimal places.",
      "Fix: Recommended session card no longer flashes a skeleton on each page navigation — lazy cache seed from sessionStorage / localStorage eliminates the micro-load.",
      "Fix: HR graph y-axis now has ±10 bpm padding around the recorded min/max — the line no longer sits pinned to the chart edges.",
      "New: Exercise review sheet shows a HR sparkline (red area chart from Oura heartrate data) for the detected activity window.",
      "New: Exercise review sheet header shows the date and time of the detected activity.",
    ],
  },
  {
    version: "1.60.1",
    date: "2026-06-24",
    changes: [
      "Fix: Exercise detection no longer queues 40+ walks — dedup bug in ExerciseDetectedCard meant every page load re-added all unreviewed Oura sessions to the store. Now deduplicates by ouraWorkoutId.",
      "Fix: Zero-distance and sub-5-minute Oura workouts are filtered out before surfacing as detected sessions.",
      "Fix: Unreviewed Oura workouts older than 30 days are excluded from the pending queue to prevent historical backlog accumulation.",
      "Fix: Saving a GPS-tracked phone session now auto-marks any overlapping Oura workout as reviewed, preventing the same walk from appearing twice.",
      "New: 'Dismiss all' button replaces 'Dismiss' when multiple sessions are queued — clears entire backlog in one tap.",
    ],
  },
  {
    version: "1.60.0",
    date: "2026-06-24",
    changes: [
      "New: Treadmill activity sessions — timer-based session on the Activity screen, post-workout distance entry, auto-calculated steps from height (stride ratio), HR pulled from Oura Ring data.",
      "New: Exercise Detected card — Oura Ring walk/run workouts surfaced as pending review sessions on the Health > Training tab. Tap to review, adjust type (walk/run), and save.",
      "New: Auto exercise detection service — background GPS tracking on Android (Capacitor) with 3-minute stall detection; detected walks/runs stored as pending sessions.",
      "New: /api/oura/hr-window endpoint — returns avg/max HR for a time window, reads local cache first, falls back to on-demand Oura API fetch.",
      "New: Oura workouts synced to DB (oura_workouts table) on each Oura Ring sync; walk/run activities shown as pending review.",
      "steps column added to activity_logs — treadmill step counts stored separately from body_metrics.steps to avoid double-counting with Health Connect.",
    ],
  },
  {
    version: "1.59.3",
    date: "2026-06-24",
    changes: [
      "Fix: Workout done screen now scrolls when HR recovery data is loaded — Share and Done buttons are always reachable.",
      "Fix: HR recovery chart line no longer clips the top edge of the graph area.",
    ],
  },
  {
    version: "1.59.2",
    date: "2026-06-24",
    changes: [
      "Fix: Scrolling on the Home and Health screens is now fully responsive — no more lag or stuck scroll caused by the drag-to-reorder gesture sensor.",
      "Fix: Pull-to-sync no longer accidentally triggers when scrolling down — the gesture now requires a sustained 20px downward movement before activating.",
      "Fix: Drag-to-reorder widgets removed from Home and Health screens; show/hide edit mode is preserved.",
    ],
  },
  {
    version: "1.59.1",
    date: "2026-06-24",
    changes: [
      "New: Pull-to-sync gesture on Home, Health, and More screens — pull down from the top of the page to trigger a full sync (Oura Ring, local changes, and server data).",
      "New: Sync runs in the background — indicator dismisses after a moment and the app stays fully responsive while data updates.",
      "Fix: Background syncs (Health Connect, Oura auto-sync, pull-to-sync) are now fully silent — no more repeated toast notifications interrupting touch gestures.",
    ],
  },
  {
    version: "1.59.0",
    date: "2026-06-23",
    changes: [
      "New: Compact readiness card — replaced the tall readiness block with a slim tappable strip (~52px). Tap to expand for full details.",
      "New: Readiness card shows all four Oura health pillars as icon chips: Sleep score (moon), Activity score (bolt), and current Heart Rate bpm (heart). Missing values show — placeholders.",
      "New: Score arc — 44px SVG ring filled proportionally, colored green (High), amber (Moderate), or red (Low).",
      "New: Expanded view shows score breakdown (Oura base → ACWR/temp adjustment → final), readiness/sleep/activity contributor bars sorted by score, and a Heart Rate today grid (Current/Min/Avg/Max).",
      "Fix: ACWR training load penalty is now suspended for the first 28 days after starting a new program, preventing incorrect readiness penalties when chronic load baseline doesn't reflect the new program's volume.",
      "Fix: Readiness API now returns activity score, sleep contributors, activity contributors, and HR stats — all fields from existing DB data, no new migrations needed.",
    ],
  },
  {
    version: "1.57.0",
    date: "2026-06-23",
    changes: [
      "New: 24-hour Heart Rate chart in Oura section — full-day 1-min HR data synced from Oura API, displayed as a smooth 5-min-averaged line chart (midnight to midnight).",
      "New: Sleep and workout windows highlighted as coloured bands on HR chart (indigo = sleep from Oura source field, orange = gym session from workout_sessions table).",
      "New: Workout session name shown in HR chart legend (e.g. 'Workout: Push' instead of 'Workout').",
      "New: Sleep hypnogram in sleep detail sheet — 5-min stage timeline (Deep/Light/REM/Awake) from Oura sleep_phase_5_min field.",
      "Fix: Home screen readiness score and workout metadata now loaded from cache before first paint, eliminating flash on repeat visits.",
      "Fix: HR recovery chart set markers now correctly positioned using LinearScale (was using CategoryScale, treating float minute-values as array indices).",
      "Fix: HR recovery chart legend now shows exercise names with colour swatches instead of S1/S2 text labels.",
    ],
  },
  {
    version: "1.56.1",
    date: "2026-06-22",
    changes: [
      "Fix: completing an AMRAP baseline set in an AI Dynamic program no longer crashes the workout screen. Root cause was Zustand 5's use of useSyncExternalStore, which bypasses React 18 batching — 8 sequential store updates produced 8 synchronous re-renders, one with inconsistent state. Fix: all 8 updates are now applied atomically in a single store action.",
    ],
  },
  {
    version: "1.56.0",
    date: "2026-06-21",
    changes: [
      "Fix: Strength Trend sparklines now update immediately after completing a workout (were stale for up to 15 min).",
      "Fix: Calendar day-overlay now refreshes after completing a workout, logging water, or saving body metrics.",
      "Fix: Editing a food log serving size on the app no longer flickers back to the old value after saving.",
      "Fix: AI pre-workout prescription card now correctly shows as used after training — no more stale Pending status next session.",
      "Fix: Serving size edits via PATCH are now validated to the same 0.01–100 range as new log entries.",
      "Performance: Logging a set no longer reads the full 141-exercise library — now uses a single targeted lookup.",
      "Fix: Logged food now appears in the meal card immediately — no longer waits for background sync to complete before updating the UI.",
      "Fix: Dark mode brand accent colours (blue, purple, orange, pink, cyan, red, gold) now apply correctly — broken CSS compound selector caused all themes to show dull light-mode values in dark mode.",
      "Fix: SQLite→API fallback now works correctly across all local-first write paths (food logs, water, supplements, activity, injury, body metrics). Previously a SQLite error would show a failure toast without trying the API.",
      "Fix: Week strip session name colour no longer uses bright brand cyan — now matches foreground text.",
    ],
  },
  {
    version: "1.55.0",
    date: "2026-06-21",
    changes: [
      "New: Exercise library expanded from 75 to 141 exercises — 66 new entries covering all major equipment types (barbell, dumbbell, cable, machine, kettlebell, bodyweight).",
      "New: Every exercise now has equipment tags — filters in the exercise picker correctly narrow results to barbell-only, dumbbell-only, machine-only, etc.",
      "New: Muscle group filter row in the exercise picker (Chest / Back / Shoulders / Arms / Legs / Glutes / Core / Traps) above the existing equipment chips.",
      "New: Exercise preview sheet — tap the ℹ️ button on any exercise in the picker or program editor to see an animated GIF, equipment badges, primary/secondary muscle tags, and how-to instructions.",
      "Fix: 11 incorrect or incomplete muscle assignments corrected (e.g. Barbell Deadlift now includes quads secondary, Ab Wheel corrected from shoulders to lats, Plank adds shoulders and glutes secondary).",
    ],
  },
  {
    version: "1.54.0",
    date: "2026-06-20",
    changes: [
      "New: AI-driven workout periodization engine — the app now dynamically prescribes sets, reps, and intensity for each session based on your performance signals (RPE trend, ACWR, sleep/HRV, soreness, rep completion, weekly volume).",
      "New: Baseline phase uses AMRAP sets to establish your working 1RM. The app then progresses you through accumulation → intensification → realisation → deload phases automatically.",
      "New: Emergency deload detection — if ACWR exceeds 1.5, you've trained 4+ consecutive days, or recovery signals are poor, the app immediately prescribes a deload session without waiting for AI.",
      "New: Training goal and auto-apply settings in program config (strength / hypertrophy / power / endurance), with per-session time budgets that constrain prescription volume.",
      "New: Phase transition UI in pre-workout screen — accept or dismiss AI prescriptions, and confirm recommended phase advances before they apply.",
      "New: AI Periodization Status card on Health > Training tab showing current phase and prescription status for each session.",
      "New: Weekly Volume vs Target card on Health > Training tab with progress bars per muscle group.",
    ],
  },
  {
    version: "1.53.0",
    date: "2026-06-20",
    changes: [
      "New: All user-facing write operations now use local-first architecture — water log, food logs (create/edit/delete), supplement CRUD, activity log, and saved meal logging all write to SQLite instantly then sync to server in the background. No API call blocks the UI.",
      "New: 'Complete' button in workouts transitions to exercise summary screen instantly (was up to 5 seconds) — server sync now runs entirely in background via fire-and-forget fetch.",
      "Fix: 'Complete' button was silently failing when SQLite (addToOutbox) threw an error; errors are now caught so navigation always proceeds.",
      "Fix: waterMl was missing from upsertBodyMetrics SQL — water log mutations pushed via sync/push are now correctly persisted to the database.",
      "New: supplements and activity_logs domains added to pushMutations outbox, enabling full offline queuing for these write paths.",
    ],
  },
  {
    version: "1.52.0",
    date: "2026-06-20",
    changes: [
      "New: Local-first offline storage now uses SQLite (via @capacitor-community/sqlite) instead of Dexie/IndexedDB. Body metrics, mood logs, sleep sessions, activity logs, supplements, injuries, and food log reads are all served from the local SQLite cache on first load.",
      "New: Supplements and injuries now write locally first when on the APK — toggles and edits are reflected instantly and synced in the background via the mutations outbox.",
      "New: Food logs, supplements, supplement_logs, and injuries are now included in delta sync — changes made offline are pushed to the server when connectivity is restored.",
    ],
  },
  {
    version: "1.51.0",
    date: "2026-06-20",
    changes: [
      "New: RPE (Rate of Perceived Exertion) is now recorded on every set. The active set card has a horizontal RPE slider (6–10) at the bottom with a description label (e.g. 'RPE 8 · Hard').",
      "New: RPE defaults are pre-filled from set intensity — 80% → RPE 8, 90% → RPE 9, 100% → RPE 10.",
      "New: Completed sets now display in a stable 2-column grid showing load, RPE, set duration and rest time. The grid pre-allocates all set cells so the active card and rest timer never shift position as sets complete.",
      "New: RPE values are persisted to the database and appear on the exercise summary screen after each exercise.",
      "Fix: RPE defaults were always 7 regardless of intensity due to a timing bug — initRpeValues was called before store.sets was set. Moved initialisation into launchExercise.",
      "Fix: Bottom action bar padding increased to 4rem minimum to clear the Android gesture navigation bar on the S25 Ultra.",
    ],
  },
  {
    version: "1.50.4",
    date: "2026-06-18",
    changes: [
      "Fix: Health > Progress tab crash on Samsung WebView resolved — strength sparkline is now rendered as pure SVG with no canvas dependency.",
      "Fix: Strength progress card in Sets mode now correctly shows estimated 1RM on the right label (regression fix).",
      "UI: Strength Trend card moved to the bottom of the Progress tab.",
      "Fix: Goals tab 'This Week' steps target now matches the home screen (weekly goal shown as daily × 7).",
      "Fix: Admin console top edge now respects the device status bar safe area.",
      "Fix: Manual sync button in Profile now bypasses the 5-minute throttle and always fetches the latest data.",
    ],
  },
  {
    version: "1.50.3",
    date: "2026-06-18",
    changes: [
      "Fix: Health > Progress tab no longer crashes with an application error on first load.",
      "Fix: 'Add Supplement' button in the Manage Supplements sheet now clears the device navigation bar on Samsung Galaxy S25 Ultra.",
      "Fix: Back button in Workout Config now correctly navigates back through browser history instead of silently switching tabs.",
    ],
  },
  {
    version: "1.50.2",
    date: "2026-06-18",
    changes: [
      "Internal: workout-card prefetch migrated from raw sessionStorage to the cachedFetch/readCacheSync cache layer — no visible change, improves offline reliability on APK.",
    ],
  },
  {
    version: "1.50.1",
    date: "2026-06-18",
    changes: [
      "Fix: 1RM estimation now correctly ignores sets with more than 30 reps (previously they were capped at 30 reps, inflating the estimate).",
      "Fix: Strength progress bar in Working mode now shows your working weight, not the estimated 1RM.",
      "Performance: Health page Body tab loads body metrics instantly from local storage before the network response arrives.",
      "Accessibility: food log sheet, food library sheet, and AI chat overlay now use Radix UI Sheet — proper focus trapping, ARIA semantics, and Android back-button dismiss.",
    ],
  },
  {
    version: "1.50.0",
    date: "2026-06-18",
    changes: [
      "New: submit feedback (bug reports & feature requests) from the Profile tab — with optional screenshot attachment.",
      "New: injury log in Health > Body tab — track muscle injuries on the heatmap, with severity levels and a day counter. Active workout will warn you when an exercise targets an injured muscle.",
      "New: supplement tracker in Nutrition — daily checklist to log your supplements, with daily reminders.",
      "Fix: calendar legend no longer overflows on long session names.",
    ],
  },
  {
    version: "1.49.0",
    date: "2026-06-17",
    changes: [
      "Health > Progress: new Strength Trend card shows your 1RM history over 90 days for each exercise in your program — swipe left/right to browse lifts, see % gain and peak.",
    ],
  },
  {
    version: "1.48.0",
    date: "2026-06-17",
    changes: [
      "Done screen now shows actual volume lifted (kg) and real sets logged instead of estimates.",
      "PR trophy card on the done screen has per-PR share buttons — tap a PR to share it instantly.",
      "Health > Training weekly stats card now shows total volume lifted this week instead of avg intensity.",
    ],
  },
  {
    version: "1.47.0",
    date: "2026-06-17",
    changes: [
      "Health > Training: new Weekly Volume card shows sets logged per muscle group this week vs. the 10–20 sets/week hypertrophy target, with color-coded bars and a target-minimum marker.",
    ],
  },
  {
    version: "1.46.0",
    date: "2026-06-17",
    changes: [
      "Exercise picker in Workout Config: tap the book icon next to any exercise to browse the full library with search and equipment filters (Barbell, Dumbbell, Cable, Machine, Kettlebell, Bodyweight).",
    ],
  },
  {
    version: "1.45.1",
    date: "2026-06-17",
    changes: [
      "Achievements page loads faster — lifetime session, volume, and set counts now read from a pre-computed table instead of scanning the full workout history on every visit.",
    ],
  },
  {
    version: "1.45.0",
    date: "2026-06-17",
    changes: [
      "Workout reminder notifications: set a daily reminder in Workout Config (weekly/rotation schedules only) — fires once per training day at your chosen time, clears automatically when you start your workout.",
    ],
  },
  {
    version: "1.44.0",
    date: "2026-06-17",
    changes: [
      "Nutrition goal recommendations now use Katch-McArdle BMR and lean-mass protein dosing when body fat % is logged — more accurate for higher body fat levels.",
      "Calendar legend now wraps neatly for programs with 4 or more sessions.",
    ],
  },
  {
    version: "1.43.0",
    date: "2026-06-17",
    changes: [
      "Added 'Sync now' button in Profile › About — tap to force a full 30-day Health Connect re-sync immediately.",
      "Health Connect: calories burned now only reads when the TotalCaloriesBurned permission is granted.",
      "Health Connect: HRV now uses RMSSD (the correct overnight metric) instead of SDNN.",
      "Health Connect: rest-timer notification is reconciled when the app resumes from background mid-rest.",
      "Fixed: deleting a food entry now shows a toast error instead of silently failing.",
      "Food quick-edit sheet now slides up smoothly with Radix animation and traps focus correctly.",
      "Cache correctness: stats page, exercise history, and workout metadata now use shared stale-while-revalidate cache.",
      "Performance: login no longer issues one DB query per default progression style (N+1 fix).",
    ],
  },
  {
    version: "1.42.4",
    date: "2026-06-17",
    changes: [
      "Fixed food logging always showing \"Failed to save food item\" when logging via scan or manual entry.",
    ],
  },
  {
    version: "1.42.3",
    date: "2026-06-16",
    changes: [
      "Performance: chart.js now loads on demand instead of on every page — home, health, and nutrition screens open faster.",
      "Performance: GPS workout screens no longer re-render on every location sample — saves battery during long runs.",
      "Performance: barcode scanner and haptic feedback plugins no longer bundled for web browsers.",
      "Performance: opening the workout screen no longer runs 3 database-wide queries just to cache your XP.",
    ],
  },
  {
    version: "1.42.2",
    date: "2026-06-16",
    changes: [
      "Cache correctness: admin exercise edits, activity-type edits, meal-type edits, and the AI workout builder now all immediately update cached data — no more stale lists for up to 6 hours.",
      "Cache correctness: logging a body metric from the overview screen now immediately refreshes readiness inputs (mood, sleep, HRV).",
      "Cache correctness: deleting or creating a program clears the program list cache, preventing deleted programs from reappearing.",
      "1RM calculation: sets with more than 30 reps now use 30 reps as a conservative floor rather than silently showing 0.",
    ],
  },
  {
    version: "1.42.1",
    date: "2026-06-16",
    changes: [
      "Security: sign-out now fully clears all cached data (SQLite, localStorage, IndexedDB) — second accounts on the same device no longer see the previous user's stats.",
      "Security: nutrition food logs and phase-set style references now verify ownership before writing, preventing cross-account data references.",
      "Reliability: editing a workout with more than 30 reps per set no longer produces an inflated 1RM estimate.",
    ],
  },
  {
    version: "1.42.0",
    date: "2026-06-16",
    changes: [
      "Estimated 1RM card (Health > Progress) now shows your current training phase and cycle (e.g. 'Accumulation · C2/4') for automatic-phase programs, and a 'Last: Push' annotation for whichever session was most recently logged.",
      "Progress bars on the Estimated 1RM card are wider and now have faint dashed reference lines at 60%, 70%, and 80% intensity so you can see at a glance where each lift sits relative to typical training zones.",
      "Latest/Working Set view toggle moved behind a small settings cog icon on the Estimated 1RM card to declutter the header.",
    ],
  },
  {
    version: "1.41.1",
    date: "2026-06-15",
    changes: [
      "Fixed the new Goals card's 'Workouts' target on Health > Progress disagreeing with the home screen's 'This Week' target (e.g. showing 1/4 instead of 1/5) for rotation-style programs.",
    ],
  },
  {
    version: "1.41.0",
    date: "2026-06-15",
    changes: [
      "Health > Progress: Estimated 1RM cards now have a Latest/Working Set toggle — Working Set shows how close today's actual top set (or bodyweight reps) is to your all-time best for that lift.",
      "Added a new Goals card to Health > Progress showing live progress toward your Steps, Calories, Water, Sleep and Workout goals, with a Today/This Week toggle.",
      "The Weight Trend card now shows direction-aware progress toward your long-term Weight and Body Fat % goals (handles both losing and gaining toward a target).",
    ],
  },
  {
    version: "1.40.1",
    date: "2026-06-15",
    changes: [
      "Fixed: renaming an exercise in Admin > Exercises failed with a database error — renames now save correctly and update the exercise everywhere it's used (programs, workout history, and personal records).",
    ],
  },
  {
    version: "1.40.0",
    date: "2026-06-15",
    changes: [
      "Added an Admin Console tool (Tools tab > 'Fix lbs logged as kg') to correct dumbbell exercise history that was logged in pounds but recorded as kilograms — converts set weights, recalculates 1RM/target/volume, and updates personal records for sessions before a chosen date.",
    ],
  },
  {
    version: "1.39.1",
    date: "2026-06-15",
    changes: [
      "Estimated 1RM progress bars on Health > Progress now compare each exercise's latest estimate against its own all-time personal record (turning gold when you're at or above your PR), instead of against the heaviest lift in the list.",
    ],
  },
  {
    version: "1.39.0",
    date: "2026-06-15",
    changes: [
      "Steps, calorie and water goals set to 'Weekly' now show your actual calendar-week progress (Monday through today) instead of a rolling 7-day total, on both the Profile Goals page and the home screen.",
      "Added a weekly water progress indicator to the home screen's Water tile when the water goal is set to 'Weekly'.",
    ],
  },
  {
    version: "1.38.0",
    date: "2026-06-15",
    changes: [
      "AI goal recommendations now consider your active program and, for automatic phase-mode programs, your current phase (e.g. deload, testing, peak) when explaining training volume changes and suggesting numeric targets.",
      "Reordered the Profile Goals cards so Daily Water Goal comes before Calorie Goal, putting Macro Targets directly below Calorie Goal.",
    ],
  },
  {
    version: "1.37.2",
    date: "2026-06-15",
    changes: [
      "The Profile Goals section header now matches Appearance/Home Widgets — an icon, title and subtitle in a collapsible card.",
      "The 'Log a new weigh-in' and 'Log body fat %' links on the Goals section now open the Health page's Body tab, where logging actually happens.",
      "AI goal recommendations now factor in your body fat % trend (alongside weight) when generating insights.",
    ],
  },
  {
    version: "1.37.1",
    date: "2026-06-15",
    changes: [
      "The Profile Goals section is now collapsible (collapsed by default), matching the other Profile sections.",
      "Weight and Body Fat % now show your latest reading alongside your target in a single 'current → target' row, instead of separate read-only and target fields.",
    ],
  },
  {
    version: "1.37.0",
    date: "2026-06-15",
    changes: [
      "Reorganised Profile into a single 'Goals' section that follows a required-info → targets → AI-recommendation workflow: current weight (read-only, from your latest weigh-in, with a link to Health to log a new one), height, biological sex, birth year and activity level, followed by your fitness goal, target weight, target body fat %, steps/sleep/calorie/water goals, and a new collapsible 'Macro Targets' pane.",
      "Macro targets (calories, protein, carbs, fat, fiber) moved from the Nutrition page settings into the Profile Goals section, and now auto-refresh after applying an AI recommendation.",
      "Edit Profile no longer edits height, sex or birth year (now set in Goals) — Display Name, Weight Goal, Timezone, Units, Food Region and password change are unchanged.",
    ],
  },
  {
    version: "1.36.0",
    date: "2026-06-15",
    changes: [
      "Added AI-powered nutrition & activity goal recommendations — set your Activity Level and Fitness Goal in the new 'Activity & Goals' Profile section, then tap 'Get AI Recommendation' for personalised daily targets (steps, calories, protein, carbs, fat, water) based on your recent weigh-ins, sleep, mood, workouts and PRs. Review the suggested changes and apply only the ones you want.",
      "Added a bi-weekly goals check-in card on the home screen that prompts you to review your nutrition/activity goals every couple of weeks, with 'Review now' and 'Remind me later' options.",
      "The Health page's TDEE calculation now uses your actual Activity Level (set in Profile) instead of a fixed 1.4× multiplier.",
    ],
  },
  {
    version: "1.35.12",
    date: "2026-06-15",
    changes: [
      "Fixed estimated 1RM (and next-session weight targets) decreasing even when you matched or exceeded your program's prescribed reps — the 1RM estimate is now corrected relative to each set's prescribed %1RM/reps, so hitting the prescription exactly keeps your 1RM stable, exceeding it raises it, and falling short lowers it",
    ],
  },
  {
    version: "1.35.11",
    date: "2026-06-14",
    changes: [
      "Fixed the block-cycle position not updating when switching to a different phase set on a program already using automatic block periodization — the cycle anchor is now re-derived from training history whenever the phase set changes, so the new set's cycle length is reflected immediately instead of needing a manual 'Recalibrate'",
      "Fixed personal records (1RMs) not being updated when a workout synced from the offline queue — syncing a session now records a new PR the same way logging it live does",
    ],
  },
  {
    version: "1.35.10",
    date: "2026-06-14",
    changes: [
      "Fixed workout sessions getting relinked to the wrong program session after reordering or removing a session in Workout Config — already-logged workouts now stay attached to the same session by id, regardless of where it moves in the list",
      "Fixed the 2nd+ exercise logged into a workout session sometimes being scored against a different training phase than the 1st (when the session straddled a block-cycle boundary) — every exercise in a session now shares the phase the session was created under, so 1RM scaling and PR recording stay consistent",
    ],
  },
  {
    version: "1.35.9",
    date: "2026-06-14",
    changes: [
      "Replaced the Profile 'On program' weeks stat (for programs using automatic phases) with overall block progress — shows 'Cycle X/Y' and your current phase name, matching the progress shown on the workout screens. Programs without automatic phases still show lifetime weeks-on-program with the 12-week review nudge.",
    ],
  },
  {
    version: "1.35.8",
    date: "2026-06-14",
    changes: [
      "Fixed the 'On program' stat on Profile counting weeks from your very first logged workout instead of the start of your current training block — it now reflects how long you've been on this block since switching to automatic phases",
    ],
  },
  {
    version: "1.35.7",
    date: "2026-06-14",
    changes: [
      "Fixed the previous data repair skipping sessions whose name (e.g. 'Push') also appears in an old, inactive program — the relink now matches against your currently active program only",
    ],
  },
  {
    version: "1.35.6",
    date: "2026-06-14",
    changes: [
      "Added a one-time data repair that relinks already-logged workouts to their session if an earlier config save had severed the link — fixes sessions still showing 'Never trained' on the workout-select screen despite being completed today",
    ],
  },
  {
    version: "1.35.5",
    date: "2026-06-14",
    changes: [
      "Fixed a session showing 'Never trained' right after completing it if you then edited any exercise's role in Workout Config — saving the program config was severing the link between a just-logged workout and its session",
      "Fixed the 'Leave workout?' warning appearing on the session-select screen after a workout was already completed",
    ],
  },
  {
    version: "1.35.4",
    date: "2026-06-14",
    changes: [
      "Fixed automatic phase progression staying stuck on the first phase (Baseline/Testing) for good — the session count that drives phase advancement was always 0 due to a broken DB join that the v1.35.2 fix didn't catch",
      "Removed the 'Block Start' date field — your position in the current block is now calculated automatically from your training history when automatic phase mode is first turned on",
      "Added a one-tap 'Recalibrate cycle position' button for automatic phase programs — recalculates your block-cycle position from your full training history with no manual counting",
      "Block-cycle progress now reflects deletions live — if a logged session is removed, the cycle count drops accordingly instead of relying on a stored counter",
    ],
  },
  {
    version: "1.35.3",
    date: "2026-06-14",
    changes: [
      "Added a 'Block Start' date field to automatic phase programs in Workout Config — lets you correct the block-cycle anchor date if phase progression looks wrong",
    ],
  },
  {
    version: "1.35.2",
    date: "2026-06-14",
    changes: [
      "Fixed automatic phase progression getting permanently stuck on Baseline/Testing cycle 1 — block cycles now advance correctly as you log sessions",
      "Baseline/Testing sessions now correctly apply the AMRAP-scaled 1RM estimate and record the active phase against the workout",
    ],
  },
  {
    version: "1.35.1",
    date: "2026-06-14",
    changes: [
      "Fixed meal reminder notifications repeatedly re-firing after being tapped",
      "Tapping a meal reminder notification now opens the Nutrition page",
    ],
  },
  {
    version: "1.35.0",
    date: "2026-06-13",
    changes: [
      "Stats now refresh instantly after a workout — XP/level, weekly stats, strength, home 'Next Session' and readiness no longer show stale numbers",
      "Switching your active program now updates the home 'Next Session' card straight away",
      "Mood, body-metric and activity logs now immediately update the readiness and weekly summaries",
      "The calorie-goal streak now respects your goal direction — staying under counts when cutting, hitting the target when bulking, within ±10% when maintaining",
      "Personal records are now only saved once a set has actually been logged (no more phantom PRs from a failed save)",
      "Bodyweight-exercise 1RM estimates now use your most recent weigh-in",
      "Smoother active-workout screen with fewer unnecessary redraws",
      "Nutrition buttons are larger, easier to tap, and properly labelled for screen readers; meal lists show a loading placeholder",
      "Hardened security: rate-limited the AI voice and exercise-generation features and restricted shared-library exercise creation to admins",
    ],
  },
  {
    version: "1.34.0",
    date: "2026-06-13",
    changes: [
      "Home screen weather chip now shows the UV index during daylight hours, colour-coded by severity",
      "Fixed the Nutrition card on the home screen linking to Health instead of Nutrition",
      "Health page now opens on the Training tab (calendar) by default",
      "Activity times (walks, runs, etc.) now show in 12-hour format",
      "Added an Estimated 1RM progress card to Health > Progress, grouped by session",
      "Fixed the workout select screen showing 'Trained today' for sessions you didn't actually train",
      "Profile screen rework: centred title, copy-to-clipboard friend code, and a new icon-based stats grid (Sessions, Sets, Volume, Best Streak, Distance, Member since/Program weeks)",
      "Step goal can now be set to a weekly target — the home Steps widget shows your 7-day total against it",
      "Toggle switches throughout the app are now a more proportionate size",
      "Fixed the Workout Config back button returning to the wrong page",
    ],
  },
  {
    version: "1.33.0",
    date: "2026-06-13",
    changes: [
      "Added meal reminder notifications — if a meal's time window ends with nothing logged, you'll get a 'Don't forget to log...' notification (Android app only); toggle globally in Nutrition Settings or per meal type in Meal Types",
    ],
  },
  {
    version: "1.32.1",
    date: "2026-06-13",
    changes: [
      "Fixed reordering sessions and exercises in the program editor not actually saving the new order — dragging now updates correctly and the order sticks after saving",
    ],
  },
  {
    version: "1.32.0",
    date: "2026-06-13",
    changes: [
      "Tapping a friend in the feed or leaderboard now opens their full profile — avatar, equipped title, level/XP progress, lifetime sessions, volume, best streak, and a trophy case of their top achievements",
      "Runner profiles now show a total distance stat alongside sessions, volume, and streak",
      "Reorder your training sessions and exercises by dragging — new grip handles in the program editor let you rearrange your program without retyping anything",
      "Fixed low-contrast session-name text on the Weekly Schedule and Friends activity cards against the dynamic background",
      "Improved contrast on the Health page's Resting HR, HRV, and SpO2 cards",
      "Fixed the accent colour occasionally reverting to green after a refresh",
      "Added more breathing room under the Start Workout button on the pre-workout screen",
    ],
  },
  {
    version: "1.31.0",
    date: "2026-06-13",
    changes: [
      "Fixed the home screen Streak card and activity bar strip not showing training history from before the current month — your streak no longer resets to almost nothing at the start of a new month",
      "Workout streak on the home screen now matches the streak shown in Achievements (one rest day no longer breaks either)",
      "Improved card contrast in light mode on the Home and Health screens",
      "Health page info buttons (Lean Mass, BMI, Trend, Balance) are now easier to tap and screen-reader friendly",
      "Added a back button to the Log Activity screen",
      "Chat screen header no longer sits under the status bar",
      "Fixed mood check-in not always saving and updating immediately",
      "Activity tracking: smoother map updates, an offline message when disconnected, and faster GPS distance updates during long activities",
      "General performance and security improvements across syncing, caching, and Health Connect",
    ],
  },
  {
    version: "1.30.3",
    date: "2026-06-12",
    changes: [
      "Dynamic background now reaches a properly dark, near-black night sky within 2 hours of sunset and holds it until shortly before sunrise, instead of the pink/magenta dusk colours lingering for hours into the evening",
    ],
  },
  {
    version: "1.30.2",
    date: "2026-06-12",
    changes: [
      "Fixed a remaining \"invalid record specified\" error in Health Connect sync — the heart rate permission key was also wrong, so sync was still failing entirely. Steps, weight, sleep, body fat, nutrition, resting heart rate, and exercise sessions now sync correctly",
    ],
  },
  {
    version: "1.30.1",
    date: "2026-06-12",
    changes: [
      "Fixed the weight dial haptic tick not firing on Android",
      "Fixed Health Connect sync failing entirely with an \"invalid record specified\" error — steps, heart rate, weight, sleep and other health data now sync correctly",
    ],
  },
  {
    version: "1.30.0",
    date: "2026-06-12",
    changes: [
      "Native haptic feedback (weight dial, session swipe, set logging, workout completion) replaces basic vibration",
      "Rest timer now sends a notification when it finishes, even if the app is in the background",
      "Status bar icons now show correctly against the app's dark theme",
      "Nutrition photo scan uses the native camera/gallery picker on Android",
      "Offline sync now resumes immediately when your connection comes back, instead of waiting for the next app open",
    ],
  },
  {
    version: "1.29.4",
    date: "2026-06-12",
    changes: [
      "Fixed an exercise shared between two sessions (e.g. an exercise that appears in both your Push and Upper sessions) incorrectly showing as already done in the other session's Recommended Workout list — completion is now tracked per session",
    ],
  },
  {
    version: "1.29.3",
    date: "2026-06-12",
    changes: [
      "Home screen greeting no longer gets cut off by the weather chip — the weather chip now sits next to the date, and your name can wrap onto a second line if needed",
    ],
  },
  {
    version: "1.29.2",
    date: "2026-06-12",
    changes: [
      "Cards on Home and Health now have a more opaque background, matching the Training Load card, so they're easier to read against the dynamic background",
      "Fixed the Workout Config screen and Nutrition meal cards rendering as solid black instead of showing the dynamic background through them",
      "The training calendar on Health now sits on its own card, fixing the sun/moon glow overlapping date cells",
    ],
  },
  {
    version: "1.29.1",
    date: "2026-06-12",
    changes: [
      "Fixed the dynamic background not appearing — it now actually shows behind the Home, Health, Workout, Nutrition, and More screens when enabled",
      "Fallback location search now shows a list of matching cities/suburbs (with region and country) to pick from, and clarifies that postcodes aren't supported",
    ],
  },
  {
    version: "1.29.0",
    date: "2026-06-12",
    changes: [
      "New optional dynamic background: an animated sky scene (gradient, sun/moon, weather effects) that follows the time of day and local weather, in the style of the Samsung Weather app",
      "Enable it from Profile > Theme & Appearance > \"Dynamic background\" — choose which tabs (Home/Health/Workout/Nutrition/More) show it, and set a fallback city if device location is unavailable",
      "Home screen now shows a small weather chip (icon + temperature) in the header",
    ],
  },
  {
    version: "1.28.0",
    date: "2026-06-12",
    changes: [
      "The AI workout builder now creates a private, per-program copy of the phase progression when you customise phase cycle lengths, named \"<template> (<program name>)\" — editing it doesn't affect other programs",
      "Renaming a program automatically renames its phase progression to match",
      "Deleting a program now also removes its phase progression, instead of leaving unused copies behind",
      "Saving a program with a name you already use now shows a clear error instead of silently overwriting the existing one",
    ],
  },
  {
    version: "1.27.0",
    date: "2026-06-11",
    changes: [
      "Trophy Case and achievements now live on the Profile tab — the separate Achievements tab has been removed",
      "Health > Training tab now shows the calendar before the training load chart",
      "Strength, Hypertrophy, S+H, Powerbuilding Progression, Baselining, and Linear Progression phase sets are now read-only \"Default\" templates — clone them to customise",
      "Widget colour pickers now offer a curated MMO-rarity palette (Common/Uncommon/Rare/Epic/Arcane/Legendary/Mythic/Primal) with a custom colour fallback",
    ],
  },
  {
    version: "1.26.0",
    date: "2026-06-11",
    changes: [
      "\"Log Activity\" now starts a live timer (mirroring the workout flow) instead of a manual entry form — pick an activity type, hit Start, and Pause/Resume/Finish when done",
      "Distance-based activities (Walk, Run, Cycle, Hike, Swim) track live GPS distance and pace, and save a route map, splits, best efforts, and elevation gain/loss",
      "Tap a logged activity on the Health > Training calendar or the Activities card to view its full stats and route on a map",
    ],
  },
  {
    version: "1.25.4",
    date: "2026-06-11",
    changes: [
      "Home screen card widgets (Body Weight, Nutrition, Sleep, Steps, Mood, Streak, This Week) can now be dragged to reorder in edit mode — previously only the Recommended Today card could be dragged",
      "The Training Load chart on Health > Training now shows a colour legend mapping each bar segment to its session name",
    ],
  },
  {
    version: "1.25.3",
    date: "2026-06-11",
    changes: [
      "Bigger 'Log' touch targets on the Health page Steps tile and on Body tab metric tiles",
    ],
  },
  {
    version: "1.25.2",
    date: "2026-06-11",
    changes: [
      "The food logger, food library, and quick-edit nutrition sheets now close on the Android back gesture instead of leaving them open and navigating away from the page",
    ],
  },
  {
    version: "1.25.1",
    date: "2026-06-11",
    changes: [
      "Fixed the post-workout summary screen instantly bouncing back to the workout screen, which also let \"Complete Workout\" be tapped repeatedly and fire duplicate completion/calendar requests",
    ],
  },
  {
    version: "1.25.0",
    date: "2026-06-10",
    changes: [
      "Health Calendar now marks days with a logged activity (run, swim, yoga, etc.) with a small dot, separate from workout-session dots",
      "Tapping a day with a logged activity now shows it in the day overview alongside workouts and body data, with type icon, time, duration, distance, and calories",
      "Activities can now be deleted from the day overview",
    ],
  },
  {
    version: "1.24.0",
    date: "2026-06-10",
    changes: [
      "Activity logging redesigned: log any activity (run, swim, yoga, etc.) from a Log Activity sheet on Workout Select, with type, title, time, duration, distance, and calories",
      "Health > Training tab now shows an Activities history card with the last two weeks of logged activities, including heart rate and notes when expanded",
      "Activity types are now configurable in the Admin Console — add, edit, reorder, and delete custom activity types with their own icon",
      "Health Connect sync now backfills heart rate, distance, and calories onto recently-logged activities once that data becomes available",
    ],
  },
  {
    version: "1.23.1",
    date: "2026-06-10",
    changes: [
      "Fixed: the Admin Console link lived on a dead profile page only reachable via the home avatar or Health 'Goals' link — it's now in More > Profile",
      "Home screen widget customization (which tiles/cards show, their colours, weight chart length) moved into More > Profile under 'Home Widgets'",
      "Home avatar and Health 'Goals' link now open More > Profile directly",
    ],
  },
  {
    version: "1.23.0",
    date: "2026-06-10",
    changes: [
      "Bodyweight exercises (push-ups, pull-ups, sit-ups, dips, etc.) now have their own workout UI — reps are the main control, with an optional collapsible 'Add weight' for weighted/assisted variants",
      "1RM, PR tracking, and intensity % for bodyweight exercises now factor in your logged bodyweight plus any added/assisted load",
      "Set targets, warmup suggestions, and 'Next Session' weight targets are hidden for bodyweight exercises since they don't apply",
      "Exercise library admin and Add Exercise now let you mark an exercise as Weighted or Bodyweight",
    ],
  },
  {
    version: "1.22.0",
    date: "2026-06-09",
    changes: [
      "You can now add new exercises to the library yourself — from exercise search, the workout builder swap panel, or the admin manager",
      "Just type a name and tap Generate — AI fills in the proper name, instructions, target muscles, and equipment",
      "Before saving, similar exercises already in the library are suggested so you can reuse or rename instead of creating a duplicate",
      "AI-generated names now follow the equipment naming convention (e.g. 'Hip Thrust' becomes 'Barbell Hip Thrust')",
      "Fixed: similar-exercise suggestions sometimes didn't show up the first time you opened Add Exercise in a session",
    ],
  },
  {
    version: "1.21.0",
    date: "2026-06-09",
    changes: [
      "Food log delete now asks for confirmation before removing an entry — no more accidental deletes",
      "Section drag-reorder on the home screen no longer scrambles position when sections are hidden",
      "Day overlay date header now shows the correct date before 10am (was showing yesterday due to UTC parsing)",
      "Distance tile no longer incorrectly opens the Steps detail sheet",
      "Home screen and health tab localStorage reads (water goal, target weight, target body fat) moved to proper React state — no longer re-read on every render",
      "Cache TTL comparisons now use epoch ms instead of ISO string — more reliable and compliant",
      "Achievements API now caches for 30 seconds to reduce DB load on the profile page",
      "Fixed exercise admin 'Save failed' error caused by null gifUrl/imageUrl failing validation",
    ],
  },
  {
    version: "1.20.9",
    date: "2026-06-09",
    changes: [
      "Recommended Today card now has a colour picker in home screen edit mode — tap the dot top-right to change the accent colour (card, border, progress bar, Start button all update together)",
      "AMRAP baseline 1RM cap: reps capped at 36 before Epley formula so very high-rep AMRAP sets no longer produce absurdly inflated 1RM estimates",
    ],
  },
  {
    version: "1.20.8",
    date: "2026-06-09",
    changes: [
      "Sleep vs Performance now compares % deviation from each exercise's own baseline instead of raw average 1RM — removes the exercise-selection bias that made heavier compound days skew the numbers",
      "Exercises need at least 3 logged sessions to contribute a baseline; single-session exercises are excluded",
      "Buckets now show +X% / −X% relative to baseline; below-baseline buckets display in red",
    ],
  },
  {
    version: "1.20.7",
    date: "2026-06-09",
    changes: [
      "ACWR now requires at least 4 non-deload sessions in the 28-day window with at least 2 older than 7 days — prevents skewed ratios from sessions bunched in the acute window with no chronic baseline",
      "Sleep vs Performance card now shows 'Not enough data yet' when there isn't sufficient paired sleep + workout data, matching the ACWR card's pattern instead of showing a raw status string",
    ],
  },
  {
    version: "1.20.6",
    date: "2026-06-09",
    changes: [
      "Calendar day detail sheet (Health → Training) now shows edit and delete buttons on each exercise row again — tap pencil to edit per-set weight/reps, tap trash to remove",
      "Fixed double macro display on single-item meal cards — P/C/F totals footer only appears when 2+ items are logged in a meal",
      "Railway builds now cache node_modules and .next/cache between deploys — build time should drop from ~7 min to ~2 min after the first warm build",
    ],
  },
  {
    version: "1.20.5",
    date: "2026-06-09",
    changes: [
      "Saved Meals reworked: single tabbed sheet with My Meals list (log / edit / delete) and inline Build tab — no more separate collapsible section and builder sheet",
      "Edit a saved meal by tapping the pencil — switches to Build tab pre-populated with existing ingredients at top",
      "Fixed double macro display in meal cards — P/C/F totals footer only shown when a meal has more than one item",
      "Equipped title now persists across full app restarts via localStorage",
    ],
  },
  {
    version: "1.20.4",
    date: "2026-06-09",
    changes: [
      "Edit saved meals: tap the pencil icon on any saved meal to update its name or ingredients in place",
      "Tappable title on More > Profile tab: tap your equipped title (or 'Tap to set title') to open the title picker",
      "Fixed exercise summary next-session grid overflowing when a progression style has more than 5 sets",
    ],
  },
  {
    version: "1.20.3",
    date: "2026-06-09",
    changes: [
      "More > Profile tab now shows your full profile: avatar, level, XP bar, stats, achievements, goals, and appearance settings — no more separate Goals page link",
    ],
  },
  {
    version: "1.20.2",
    date: "2026-06-09",
    changes: [
      "Nutrition photo scan: photo now shows a preview + optional context field before sending to AI — add notes like 'it\\'s protein pasta' to improve accuracy",
    ],
  },
  {
    version: "1.20.1",
    date: "2026-06-09",
    changes: [
      "Fixed profile name/details showing as blank on first app load — now server-rendered with no flash",
      "Fixed cycle progress bar always showing empty — session ID now correctly linked when logging exercises",
      "Progress bar now shows per-phase progress (resets each phase) instead of whole-program progress",
      "Fixed nutrition photo scan showing 'Network error' instead of a real error message when AI is unavailable",
    ],
  },
  {
    version: "1.20.0",
    date: "2026-06-08",
    changes: [
      "Nav restructure: bottom nav now has Home, Nutrition, Workout, Health, and More tabs",
      "Nutrition moved to its own standalone page (/nutrition) — no longer buried inside Health",
      "Health tab now has Body / Training / Progress sub-tabs — training stats and calendar visible without leaving Health",
      "More tab (/more) replaces separate Profile/Config pages — contains Profile, Achievements, Friends, and Config",
      "Friend system: add friends by email or TAI-XXXX code, activity feed shows friends' PRs and workouts",
      "Friend leaderboard: weekly and all-time rankings for sessions, volume, and streak",
      "Achievement badge tiers: Bronze / Silver / Gold borders and glow based on XP reward",
      "New badge shimmer animation on first view of a newly-unlocked achievement",
      "Trophy case: pin up to 3 achievement badges to your profile showcase",
      "Equippable titles: earn titles by unlocking milestone achievements, display alongside your name",
      "Season system: quarterly snapshots with Gold/Silver/Bronze placement badges",
      "Public profile pages at /profile/[userId] — visible to friends",
      "Weekly AI digest now includes friends activity context",
      "Log Activity placeholder on Workout tab (activity logging deferred to next session)",
    ],
  },
  {
    version: "1.19.0",
    date: "2026-06-08",
    changes: [
      "Google Calendar: workout events now save automatically at end of session (was silently skipped because the session log was cleared before the calendar call)",
      "Complete Workout button now appears instantly after finishing the last exercise (previously required an API round-trip to reappear)",
      "Cycle progress bar moves after every logged session, not just on full-cycle completion — shows exact session-level progress through the program",
      "Health tab body metric sheets and nutrition settings now dismiss with Android back gesture",
      "Body tab log/info buttons enlarged to meet 44dp touch target minimum",
      "Samsung WebView gradient backgrounds fixed on Body tab cards (willChange: transform compositor fix)",
      "Done screen safe-area padding prevents buttons being hidden behind gesture bar",
      "Exercise summary sets grid now supports 4–5 sets without layout overflow",
      "Timezone-correct streak calculation — streak no longer resets incorrectly before 10am AEST",
      "Food and workout streaks now use AEST dates (were using UTC, causing wrong dates before 10am)",
      "User upsert now correctly resolves email conflicts, preventing duplicate user rows on re-auth",
      "Exercise log and set data now written in a single DB transaction — no more partial logs on network drop",
      "Session name now always correct in exercise logs (fixed stale closure)",
      "High-rep sets (>30 reps) excluded from 1RM calculation to prevent inflated estimates",
      "Date format with dashes now correctly handled in exercise log route",
      "Saved meal quick-log now invalidates nutrition cache immediately",
      "Body metric save no longer briefly flashes old value after writing",
      "Sync-workout no longer double-counts sessions on re-sync",
      "Next-session API no longer crashes for users with null timezone",
    ],
  },
  {
    version: "1.18.0",
    date: "2026-06-08",
    changes: [
      "Workout builder: optional baseline week — toggle 'Add baseline test week' on review to prepend an AMRAP test cycle before your program starts",
      "Baseline week: each exercise shows AMRAP Test instructions instead of set targets — pick a challenging weight and do as many reps as possible",
      "Baseline 1RM: rep count is scaled down by a rep-band factor (≤5 reps: 100%, 6–8: 97%, 9–12: 93%, 13–20: 88%, >20: 82%) for a conservative estimate that seeds your working weights",
      "Baseline PRs are always recorded even if a deload flag is active",
      "Exercise ready screen shows suggested starting weight (~65% of last known 1RM) during baseline",
      "Set card badge shows 'A' and logged row shows 'AMRAP · Logged' during baseline",
    ],
  },
  {
    version: "1.17.0",
    date: "2026-06-07",
    changes: [
      "Home screen edit mode no longer locks scrolling — drag-to-reorder works without preventing normal scroll",
      "Card widgets (Weight, Nutrition, Sleep, Steps, Mood) now have colour pickers — tap the colour dot in edit mode or go to Profile → Card Widgets",
      "Streak and This Week sections also have colour pickers in edit mode",
      "Nutrition: Saved Meals section on the Health tab — quick-log a saved meal in one tap",
      "Nutrition: food logger now has Recent / Saved Meals / Add Food tabs",
      "Meal builder: when a food search returns no results, a link appears to add the searched item as a new food immediately",
      "Workout builder: new Program Length step — pick 8 / 10 / 12 / 14 / 16 / 20 weeks or use a custom stepper",
      "Workout builder review: phase cycle counts are scaled to your chosen program length and can be edited per-phase",
      "Workout builder: linear programs no longer incorrectly show phases",
      "Workout builder: phase structure picker no longer includes 'Linear Progression' as an option (it belongs to linear mode)",
    ],
  },
  {
    version: "1.16.0",
    date: "2026-06-07",
    changes: [
      "Metric tiles on home screen now navigate to the Body tab when tapped, and show a Log chip to log data without navigating",
      "Streak and This Week cards tap through to Stats",
      "Advanced Settings (Progression Sets + Phase Sets) moved inside the Workouts section in Config, collapsed by default",
      "Body screen: new tiles for Distance, Calories Burned, BMI, Weight Trend, Energy Balance, and Lean Mass",
      "BMI category now uses body fat % thresholds when available — accurately classifies muscular builds as Athletic instead of Overweight",
      "Log buttons added to Body Fat % and Steps tiles",
      "BMI, Trend, Balance, and Lean Mass tiles have a small ⓘ button that reveals how the value is calculated",
      "Profile: sex field added (Male / Female / Other) and date of birth simplified to birth year only",
      "Profile: Goals section renamed from Daily Goals; duplicate achievements button removed",
    ],
  },
  {
    version: "1.15.0",
    date: "2026-06-07",
    changes: [
      "APK: long-press any home section to drag and reorder — no longer need to tap the grid edit icon first",
      "APK: screen stays on during active workout and rest timers — returns to normal timeout after workout is done",
      "APK: PiP no longer opens when pressing Home from the pre-workout screen",
      "APK: haptic feedback now works reliably (VIBRATE permission was missing from the manifest)",
      "Powerbuilding goal % range corrected to 80–90% in the training goal selector",
      "This Week counter now shows the correct target from your program schedule instead of a hardcoded 5",
      "Builder phase review shows amber 'style missing' warning if a phase has a null style, rather than silently showing only the cycle count",
      "Saving body metrics, food logs, and nutrition targets now reflects immediately rather than serving stale cached data",
      "Mood log, readiness score, and history day overlays are now cached — fewer server round-trips on each home screen load",
      "Sign-out clears all local cache so a second account on the same device cannot see the first user's cached data",
      "Security: food search LIKE wildcards now escaped; workout completion restricted to session owner",
      "AI chat and sleep correlation date windows fixed for AEST users (were returning UTC dates, showing wrong day's data before 10am)",
    ],
  },
  {
    version: "1.14.0",
    date: "2026-06-07",
    changes: [
      "Fixed S+H Progression Peak phase showing '2 cycles' with no sets/reps detail (Strength 4-set style was missing due to a silent migration failure)",
      "Training goal selector redesigned as a spectrum scale — shows where each goal sits on the volume-to-intensity continuum with accurate % ranges",
      "Home screen sections can now be individually hidden — tap the eye icon in edit mode, or toggle in Profile → Home Widgets → Home Sections",
      "Hidden sections shown in a 'Hidden sections' restore panel at the bottom of the home screen while in edit mode",
    ],
  },
  {
    version: "1.13.2",
    date: "2026-06-06",
    changes: [
      "Fixed Health Connect steps, distance and calories combining two days into one on fresh sync",
      "Fixed builder phase progression showing no sets/reps detail for Hypertrophy Intensification (and audited all goal phase sets)",
      "Fixed '~Xw left' showing whole-block time remaining instead of current phase time remaining",
    ],
  },
  {
    version: "1.13.1",
    date: "2026-06-06",
    changes: [
      "PiP workout view now shows a circular ring timer — arc fills during rest, pulses during a set, turns red when you go over time",
      "PiP set controls reordered to Reps −, Reps +, Log",
    ],
  },
  {
    version: "1.13.0",
    date: "2026-06-06",
    changes: [
      "Download the Android APK directly from the app — link in Profile → About and a dismissible banner on the home screen",
      "APK link always points to the latest GitHub release — no manual update needed",
    ],
  },
  {
    version: "1.12.0",
    date: "2026-06-06",
    changes: [
      "AI builder: 4 training goals (Hypertrophy, Strength + Hypertrophy, Powerbuilding, Strength) each auto-select the correct phase progression — no manual phase picker step",
      "Builder review screen now shows the full phase progression timeline (Accumulation → Intensification → Peak → Testing → Deload) with cycle counts and set/rep/% info before saving",
      "Powerbuilding goal uses Powerbuilding Progression: 4 accumulation cycles at 4×6 @ 80%, intensification at 5×5 @ 85%, peaking at 3×3 @ 90%",
      "Going back from the review screen now clears the generated program so re-generating picks up the new goal",
    ],
  },
  {
    version: "1.11.0",
    date: "2026-06-05",
    changes: [
      "Workout builder now fills large muscles (chest, back, quads, hamstrings, glutes) to their target sets before adding shoulder/arm isolation work",
      "Builder generates clean session names — Push, Pull, Legs, Upper Push, Lower Squat etc. — no parenthetical muscle annotations",
      "Home screen card widgets (Sleep, Steps, Mood, Nutrition, Weight Trend) are now individually draggable anywhere in the feed",
      "Nutrition: custom name input appears when saving a food item to your library",
      "Profile widget toggles and card corner icons now use crisp Lucide vector icons instead of emoji",
      "Theme colour picker: rainbow hue slider lets you pick any accent colour, alongside the 8 preset swatches",
    ],
  },
  {
    version: "1.10.1",
    date: "2026-06-05",
    changes: [
      "Fixed tinted card backgrounds (streak, this week, nutrition) disappearing in the Android APK after loading",
    ],
  },
  {
    version: "1.10.0",
    date: "2026-06-05",
    changes: [
      "AI workout builder now assigns Powerbuilding (4×6 @ 80%) to primary compounds for strength+hypertrophy goals — the sweet spot between strength and size",
      "6 new progression style variants added: Hypertrophy 3-set, Strength 3-set, Strength 4-set, Peak 4-set, General 4-set, and Powerbuilding",
      "Strength style updated to 5×5 @ 80% — more strength volume per session",
      "Rest times are now percentage-driven: 80% intensity = 120s rest, 90% = 180s rest",
      "AI builder time budget is now accurate for each goal type — strength+hypertrophy sessions correctly account for longer rest periods",
      "Swapping an exercise in the builder review now keeps its progression style assignment",
      "AI chat refinements now correctly preserve and assign progression styles",
      "Builder now returns a clear error if no exercises match your equipment selection, instead of generating an invalid program",
    ],
  },
  {
    version: "1.8.3",
    date: "2026-06-04",
    changes: [
      "Barbell Squat now shows the correct GIF — fixed dataset name lookup (Barbell Full Squat) that was returning unrelated exercises",
      "Dumbbell Curl GIF corrected — matched to Dumbbell Biceps Curl in the dataset",
      "GIF sync now covers all exercises in the library, not just ones already in your program or history — fixes 'No GIF' for exercises like Adductor Machine",
      "Exercise GIF unmatched count in admin now reflects the true number across the full library",
      "Recovery pills on the workout selector now show all muscles trained in the session — no more single-muscle pill looping",
      "Home screen sleep and nutrition no longer show yesterday's data after midnight — cache is date-validated before use",
      "Workout header no longer briefly flashes the session UUID before the name loads",
      "Admin page and profile page now show the bottom navigation bar consistently",
      "Exercises tab in admin console now correctly labelled (was showing 'Invites')",
    ],
  },
  {
    version: "1.8.2",
    date: "2026-06-04",
    changes: [
      "Exercise names now include equipment — workouts show 'Barbell Squat', 'Dumbbell Romanian Deadlift', 'Cable Lateral Raise' etc. for accurate GIF matching",
      "All exercise history preserved — existing logs automatically migrated to the new specific names",
      "AI workout builder now includes a schedule step — choose rolling rotation (with live example) or fixed weekly days",
      "Session names no longer show as UUIDs in the workout header — displays the human-readable name",
      "Muscle heatmap on the workout selector correctly reflects the session's actual exercises",
      "Session names in calendar and training load legend are cleaner — AI-generated parenthetical muscle lists stripped",
      "Setting a program as active is now instant (optimistic update)",
    ],
  },
  {
    version: "1.8.1",
    date: "2026-06-03",
    changes: [
      "Active workout header now shows phase name and cycle number (e.g. Hypertrophy · C2/4) when using a phase-based program",
      "Meal types in Nutrition Settings can now be drag-to-reordered — grip handle is functional",
      "Safe-area insets added to all scrollable pages — content no longer clips behind the home indicator on notched devices",
      "Multiple timezone bug fixes: ACWR chronic load span, morning briefing date window, and early-deload banner rollover all now respect the device timezone",
      "Faster workout logging — set writes are now a single batch DB insert instead of one query per set",
    ],
  },
  {
    version: "1.8.0",
    date: "2026-06-03",
    changes: [
      "AI-powered workout builder: 7-step wizard generates personalized training programs via Gemini based on equipment, time, goals, and muscles",
      "Intelligent exercise count calculation — 60min session = ~5 exercises; scales with available time and training frequency",
      "Science-backed volume guidelines built into AI prompts — hypertrophy 10–20 sets/muscle/week, strength 15–25, mixed 15–20",
      "Recommended training splits based on frequency: 1d=Full Body, 2d=Full Body×2, 3d=PPL, 4d=UL×2, 5d=PPL+Upper+Lower, 6d=PPL×2",
      "Equipment selection with two distinct categories: Home gym (individual pieces: dumbbells/barbell/cables/kettlebells) and Commercial gym (Full Gym standalone)",
      "Days per week dial — WeightDial component now perfectly centred regardless of viewport size",
      "Review screen with exercise swap dropdowns — instantly swap to alternative exercises for the same muscle group",
      "AI refinement chat — message the AI to request changes (e.g., 'Make it more glute-focused') and see the program update in real-time",
      "Save to templates — generates program saves to the workout templates library via existing API",
      "Phase set integration — auto-resolves phase structure names (Linear Progression, Baselining, Phase-Based Progression) with graceful fallback logic",
      "Rate limiting 20/hr per user on both generate and chat endpoints — prevents abuse while allowing interactive refinement",
    ],
  },
  {
    version: "1.7.2",
    date: "2026-06-02",
    changes: [
      "Accessibility: added aria-labels to all icon-only buttons for screen reader compatibility",
      "Food logger back-navigation fixed via step stack — prevents 'libraryItemId' heuristic bugs",
      "Meal-type chips and quantity buttons enlarged to 44dp minimum (Android touch target)",
      "Recent items row height set to 48dp minimum for easier tapping",
      "Exercise stats sheet: added AbortController to prevent stale fetch overwrites when switching exercises",
      "Exercise stats sheet: error state now displays instead of blank sparkline on fetch failure",
      "Rate-limit map now prunes expired entries every 5 minutes to prevent unbounded growth on long-running servers",
      "Mobile auth token pruning continues to clear expired tokens on create/validate",
      "Barcode and exercise-gif parameters now validated with Zod for length and format constraints",
      "Rest timer ring and weight dial now responsive — adapt to viewport size for better mobile UX",
      "Per-key in-flight lock added to cachedFetch to prevent concurrent fetches for the same cache key",
    ],
  },
  {
    version: "1.7.1",
    date: "2026-06-02",
    changes: [
      "Session type switching now resets stale workout state — prevents weight/rep carryover when changing from Push to Pull, etc.",
      "Rep +/− buttons enlarged to 48×48dp (Android minimum touch target) for easier tapping on mobile",
      "1RM calculation guards against empty weight arrays — prevents -Infinity propagation from edge cases",
      "Workout store now tracks date and resets yesterday's logged exercises on app reopen — fixes pre-workout screen showing old data",
    ],
  },
  {
    version: "1.7.0",
    date: "2026-06-02",
    changes: [
      "Block Periodization mode for training programs — defines a sequence of named phases (Accumulation → Intensification → Peak → Deload) each with a progression style and duration",
      "Phase editor in Config: drag-to-reorder phases, set duration in cycles, assign Primary and Secondary styles per phase",
      "Enabling Block Periodization auto-populates 5 default phases with sensible styles (Hypertrophy, Strength, Peak, Deload, General)",
      "New Accessory phase type: accessories always follow the Accessory phase style regardless of the current block — set it once, never think about it again",
      "Default progression styles (Hypertrophy, Strength, Peak, Deload, General) seeded automatically for new users",
      "Phase badge shown on session cards on the workout select screen",
      "Block progress card on home screen — shows current phase name, cycle within phase, and approximate weeks remaining",
      "Early deload card on home screen when the readiness score recommends backing off",
      "Deload banner and current phase indicator shown on the pre-workout screen",
      "Deload sessions excluded from all stats aggregates (volume, sets, intensity, duration) and from the chronic ACWR window",
      "Deload days marked with an amber 'D' badge on the weekly training load bar chart",
      "Phase and early-deload flag stamped on every workout session for accurate historical reporting",
    ],
  },
  {
    version: "1.6.0",
    date: "2026-06-01",
    changes: [
      "7-day nutrition chart on Health tab — bar chart showing calories, protein, carbs, or fat per day with a metric toggle",
      "Today's bar turns orange when over calorie target; 7-day average shown as caption",
      "Recently logged items shown in the food logger when a meal slot is pre-selected — tap to re-log without scanning",
      "Daily calorie progress bar in the Assign step — shows total calories today + this item vs. target",
      "AI scan confidence now shown as a colour-coded percentage bar (green/amber/orange) instead of a text badge",
      "Barcode not-found now shows a dedicated screen with 'Scan photo instead' and 'Enter manually' options instead of silently falling back",
      "AI chat now includes today's food logs and nutrition targets in its context — Claude knows what you've eaten today",
      "Workout cache invalidated after saving program config — exercise list now reflects changes immediately without requiring a manual reload",
      "Package renamed from 'google-sheet-super-agent' to 'trainingai'",
    ],
  },
  {
    version: "1.5.2",
    date: "2026-06-01",
    changes: [
      "Barcode scan now returns correct per-serving macros — previously returned per-100g values, inflating numbers by up to 2.5× for a 40g bar",
      "Serving size parser handles formats like '1 bar (40g)' correctly",
      "Adjusting serving size in the Review step live-scales all macros proportionally",
      "Food logs and saved meal quick-log now use AEST date — items logged before 10am were being filed under yesterday's date and not appearing",
      "Timezone rule added to CLAUDE.md as a standing instruction to prevent future UTC date bugs",
    ],
  },
  {
    version: "1.5.1",
    date: "2026-05-31",
    changes: [
      "Barcode scanner now uses native Capacitor MLKit on Android — faster, better in low light; static import fixes 'failed to resolve module specifier' error",
      "Barcode scanner camera pass-through fixed: portal to document.body + CSS visibility hide so the nutrition page no longer bleeds through behind the camera",
      "Nutrition data cached in SQLite (meal types + targets: 6h TTL, today's food logs: 60s TTL) — loads instantly on return visits",
      "Nutrition date now uses AEST timezone — food logs and mood fetch no longer show the wrong day before 10am AEST",
      "Warmup exercise strip now shows animated GIFs instead of static JPEG thumbnails",
      "Session timer no longer carries over between workouts — switching from Pull to Push resets the timer",
      "Bottom nav shows 'Leave workout?' confirmation when navigating away mid-workout",
      "beforeunload warning added when trying to close the app mid-workout",
    ],
  },
  {
    version: "1.5.0",
    date: "2026-05-31",
    changes: [
      "Full nutrition logging system: AI photo scan, barcode scan (Capacitor + ZXing), free-text AI description, manual entry",
      "Gemini 3.1 Flash Lite analyses food photos and text descriptions — returns calories, protein, carbs, fat, fiber, sugar, sodium, saturated fat",
      "Barcode scanning looks up Open Food Facts database; falls back to manual entry if not found",
      "Dynamic meal types (Breakfast, Lunch, Dinner, etc.) — fully user-configurable, auto-suggested by time of day",
      "Saved meal templates for one-tap quick-logging of repeated meals",
      "Custom daily macro targets (calories, protein, carbs, fat, fiber) stored in DB",
      "Nutrition tab moved first in Health tab order; macro ring + meal cards replace the static placeholder",
      "Food region setting (AU/US/UK/NZ) biases AI toward local brands — stored per user",
      "Calorie goal migrates from localStorage to nutrition_targets DB automatically on profile load",
    ],
  },
  {
    version: "1.4.0",
    date: "2026-05-31",
    changes: [
      "Stats page redesigned: calendar at top, training load below, weekly AI summary as a compact pill at the bottom",
      "Training load bars now reflect actual session volume (kg lifted) — heavier sessions show taller bars",
      "Weekly AI summary collapses to a single-row pill by default; tap to expand the full weekly analysis",
      "All dates and times throughout the app now use your local timezone (GMT+10) — no more UTC drift",
      "Training load bars colour-coded by session type, matching calendar dot colours",
      "Readiness score moved to the home/overview page",
      "Weekly stats window fixed to Monday–Sunday ISO week; abandoned sessions no longer inflate counts",
    ],
  },
  {
    version: "1.3.0",
    date: "2026-05-30",
    changes: [
      "Exercise GIFs and thumbnails now show in the stats sheet and warmup screen — JPEG loads instantly, animated GIF swaps in once ready",
      "Exercise media sourced from forked dataset (1,324 exercises) — no API key or cost required",
      "Media cached in DB on first use per exercise; every subsequent open is instant",
      "AI chat context capped: 14-day body metrics window, compact summaries for sessions older than 15, 10k-char hard limit on training data",
    ],
  },
  {
    version: "1.2.1",
    date: "2026-05-30",
    changes: [
      "Morning briefing now pops up as a dismissible sheet — no longer a static card on the home screen",
      "Morning briefing resets at local midnight (AEST) instead of UTC midnight",
      "Muscle recovery strip auto-scrolls through all muscles as a marquee — no touch required",
      "Recovery strip filters to the current session's muscles and updates as you swipe between sessions",
      "Recovery data cached locally — pills appear instantly on return visits",
      "CLAUDE.md updated to reflect PostgreSQL data model — removed all stale Google Sheets references",
    ],
  },
  {
    version: "1.2.0",
    date: "2026-05-30",
    changes: [
      "Muscle recovery estimator — colour-coded chips on workout select screen showing recovery % per muscle group since last session",
      "Exercise library filters now dynamic — tabs match your actual program sessions instead of hardcoded Push/Pull/Legs",
      "AI morning briefing card on home screen — Gemini 2-3 sentence daily summary of sleep, training load, and HRV, cached per day",
      "ACWR and Sleep vs Performance cards moved from Stats to Health page",
    ],
  },
  {
    version: "1.1.1",
    date: "2026-05-30",
    changes: [
      "Admin console speed — isAdmin stored in JWT, eliminating extra DB lookup on every admin request",
      "Pending-user badge now visible on home screen profile avatar button",
      "Calendar workout start times fixed — AEST midnight no longer incorrectly treated as real start",
      "Weekly digest now renders Gemini markdown (bold, lists, headings) correctly",
      "Training Load (ACWR) card: added explanatory info panel with threshold guide",
      "Sleep vs Performance card: added explanatory info panel",
      "Mood check-in shortcut added to Trained Today / Recommended card on home screen",
    ],
  },
  {
    version: "1.1.0",
    date: "2026-05-30",
    changes: [
      "Admin notification badge on Profile showing pending user count",
      "AI chat context truncation — capped at 20 turns and 50 sessions to stay within Gemini limits",
      "Program week tracker on Profile stats strip — shows weeks running and prompts review at 12w",
      "Workout start time wired through to DB — session duration now reflects actual start, not midnight",
      "Lean mass trend chart on Health > Body tab derived from weight + body fat %",
      "Acute:Chronic Workload Ratio (ACWR) insight card on Stats page",
      "Personal record tracker — new all-time 1RM detected per exercise, trophy card on Done screen",
      "All-time 1RM shown in exercise stats sheet",
      "Readiness/Energy Score card on home screen from sleep, HRV, RHR, and training load",
      "Sleep vs Performance correlation insight on Stats page",
      "Weekly AI digest card on Stats page — Gemini summary, cached by week",
      "Removed all hardcoded Push/Pull/Legs session name assumptions across the codebase",
    ],
  },
  {
    version: "1.0.0",
    date: "2026-05-30",
    changes: [
      "Workout select: single-card carousel with fixed muscle body diagram",
      "Muscle heatmap stays visible during session swipes — only colours update",
      "Chart.js sparklines with last-value label in exercise stats and summary",
      "Health Connect: SpO₂, HRV, resting heart rate sync",
      "Workout state persists across page reloads (Zustand + localStorage)",
      "Session timer runs from warmup through to workout complete",
      "Mood check-in moved to warmup screen",
      "Offline-first workout logging with outbox sync",
      "Drag-to-reorder home screen sections",
      "Native Android APK with Health Connect integration",
    ],
  },
];

export const CURRENT_VERSION = CHANGELOG[0].version;

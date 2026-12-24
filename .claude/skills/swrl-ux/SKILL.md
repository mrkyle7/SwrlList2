---
name: swrl-ux
description: Use for any change people will see in Swrl List, on phones (app) and desktop (website) - a new feature, state, button, screen, sheet, card, wording or restyle. The app's own UX rules - its audience, the journeys a change must reach, the patterns and components to reuse, sizes, colours, wording, feedback - and how to check them in the browser by measuring. Read before designing, and again before saying UI work is done.
---

# Swrl List UX

Swrl List is both an installable app on phones and a website on computers,
and both must feel made for the device: one-handed and thumb-sized on a
phone; a proper desktop site with a sidebar, room to see more at once, hover,
and a keyboard on a computer. Never a phone layout stretched across a big
screen. People come to it to find something to watch tonight, to add a thing
a friend mentioned in five seconds, and to swrl something they loved to a
friend. Ordinary, non-technical people. Every rule below serves those three
moments, on both.

The owner's instructions and `CLAUDE.md` win over this skill. The
`design-taste-frontend` kit is background reading on type, buttons and copy;
where it and this skill differ, this skill is the app's.

## 1. Before designing: the journeys

A change to what a swrl shows (a state, a field, a button) is rarely one
screen. Walk `docs/user-journeys.md` first, mark every row "changes" or "not
affected, because ...", and build every "changes" row in the same PR. Ask, for
the change:

- **Both layouts:** every journey on a phone (360-430px) and on desktop
  (1025px and up), signed in and signed out.
- **Me:** home tiles, Your list (order, card, quick buttons, filter), Pick for
  me, search results, the swrl page (phone and desktop), the Swrls inbox.
- **My friends:** their page's tabs, the swrl page's friends card, Discover's
  friends' activity.
- **Everyone else and signed-out visitors:** what a public page shows, and the
  login prompt a button gives them.
- **Ways out:** undo, the opposite action, what other states it clears (done
  clears in progress).

## 2. Reuse these patterns before inventing one

| Need | Pattern | Where |
| --- | --- | --- |
| A thing in a list (lists, search, Swrls inbox) | One card, built from the `#swrl` template everywhere (the inbox is the exception below): compact (56px poster, icon buttons bottom right) or detailed (92px poster, labelled buttons in an equal grid). The Filter / Compact / Detailed toolbar switches them (on Your list it starts with the Later / Watching / Done switch). On desktop the cards sit in a grid of columns, never one card stretched across the page | `#swrl` template, `components/swrl.js` |
| An overview of what Swrl List is doing for me | Sideways rows of posters, the Discover rows' tiles (`strip()`): a 20px bold heading, 104px posters with title and a muted caption ("Ana loved it", "Watching"). On home, at the foot, across every category: Carry on, Loved by friends with your taste, **Your best matches** (88px round faces, "You both loved 2 things", opening their list), Friends' recent activity; each only when it has something. No friends: a pink-tinted card "Swrl List is better with friends" with a filled **Find your friends**. Signed out: "What you can do with Swrl List", 232px white cards with a pink line icon, then **Log in to start your list**. On phones the rows scroll to the screen's edges | `components/homeStrips.js`, `components/categoryStrips.js` |
| The Friends screen | Like home's rows, all about friends, across every category. From the top: **Requests to you** (white 16px-round cards: 44px face, name, Accept / Decline); **Your friends**, every friend as an 88px face, most taste in common first, then by name, captioned "You both loved 2 things" or "5 things on their list", ending with a dashed **Add a friend** circle that scrolls to the search and puts the cursor in it; then Swrled to you (See all → inbox), Loved by friends with your taste, Friends' recent activity (a swrl in one row only). Then Add a friend (search by name only), Requests you sent, and **Manage your friends**, a closed `<details>` holding the rows with Remove (asks first). No friends: the pink "Swrl List is better with friends" card above the search. A face or row opens their list; rows' names are buttons, so Tab reaches them | `views/friends.js`, `components/friendsOverview.js`, `model/friendsOverview.js`, `personTile`/`stripFrame` in `components/homeStrips.js` |
| Telling the friend who recommended it what I thought | Right after **Mark as done** on a swrl a friend swrled me: a sheet (a dialog on desktop), "Tell Bobby what you thought", "You've done Past Lives.", their words in two lines, a box "Reply to Bobby" for each sender (three at most, newest first), a filled **Send** (off until something is written) and **Skip**. Send replies on the recommendation, the same conversation as Reply in the inbox and on the Friends tab; Skip, a tap outside or Esc close it; asked once per recommendation. The keyboard waits on phones, the cursor starts in the first box on desktop. On the swrl's **Friends tab**, each recommendation card has the conversation under it (an outlined **Reply** or **Message** button; it opens by itself when there is one) | `components/replySheet.js`, `model/replyPrompt.js`, `addReplies` |
| A recommendation in the Swrls inbox | The recommendation is the point, so the card is the poster and title, then who sent it (face and name, one 44px button to their list, and the date) with their **whole message** in a grey speech bubble (16px, wrapped, never cut to a line; pink-tinted while unread, with a "New" pill by the title), then three things: one filled **Add to your list** (turns into an outlined "✓ On your list", or "Done"; select again to take it back), **Reply**, and **⋯ More**, which opens a row under them: Mark as read / unread, Mark as done, Dismiss (with Undo in the toast). Love, Swrl to a friend and the quick buttons are not on inbox cards (they stay wired, hidden): tap the card for the swrl's page. "From you" cards show "To Bobby" and the message with just Message. Esc closes More and returns to its button | `components/recommendation.js`, `.recommendation*` |
| A settings screen | A light grey page, one readable column (720px at most): each section an icon heading (22px pink line icon, 17px bold), a white rounded card of choices (title 16px and a muted hint on the left, a drawn radio on the right that fills pink, rows 60px with hairlines between, the chosen title in pink), then a short muted note. Rows are labels, so the whole row picks; arrows move between choices; the focused row gets the blue ring. Delete my account is its own white card at the end, red only in its heading and buttons, and asks first. Choices that combine (AI & API tokens' "What it may do") are the same rows with a rounded-square checkbox; a secret shown once (a new token) sits in a pink-edged card with Copy and Done, and is cleared when the screen goes | `#settingsView` in `www/index.html`, `views/settings.js` |
| Letting an agent in (OAuth) | The Connect screen `/connect/<id>` (no menu or back; "Connect an agent"): a white card with the agent's name and host (logo only when verified), a "Verified" or "Not verified by Swrl List" badge, one sentence on who is asking, then the Settings checkbox rows for each permission (a note when it changes things; irreversible ones start unticked unless verified, and an unverified agent needs a confirm tick), the account it connects to, a filled **Connect** (off until something is ticked) and an outlined **Not now**; side by side with Connect on the right on desktop. Settings → **Connected agents**: a card row per agent with its host, badge, permissions and date, and an outlined **Disconnect** (instant) | `views/connect.js`, `views/settings.js`, `model/connect.js` |
| An album's tracks, a podcast's episodes | On the swrl page after the story: the facts (Released "1 July 2022" or "July 2022", Tracks "8 tracks · 41 min", Label, Content "Explicit"; for a podcast Episodes and Latest episode), then a grey rounded list: **Tracks** (number right-aligned in its own column, name, a small grey "E" for explicit with a title, length on the right; "Disc 1" / "Disc 2" headings when there are several; over 12 tracks, the first 10 and an outlined 44px "Show all N tracks") or **Latest episodes** (name, then "1 December 2026 · 1 hr 49 min"). The lists are shown live, never saved with the shared swrl | `buildTrackList` in `components/swrlPageSections.js`, `model/music.js` |
| My note on a card | My latest note under the swrled-by line, same 16px icon column: one grey line in compact, a quiet box with a pink edge (up to 3 lines) in detailed (`.swrlNote`, `showNote`) | `components/swrl.js` |
| Something is in a tab | A small pink dot after the tab's name (Notes); a count badge only when the number matters (Friends) | `components/pageTabs.js` |
| My state on a card | A small pink pill under the title (`.swrlProgress`: "Watching") | `components/buttons.js` |
| An on/off action | A pair of buttons, one shown: off is an outline icon, on is filled or pink (`.swrlLoved`/`.swrlNotLoved`, ...) with "Tap to undo" in its label | `#swrlButtons`, `#swrlPageButtons` |
| Actions on the swrl page | Two big actions (On your list, Swrl to a friend), then an equal grid of toggles that stacks icon over label on phones; pills in the header on desktop | `.pageActions`, `.pageToggles` |
| Choosing filters or options | A bottom sheet on phones, a centred dialog on desktop, with chips, "Clear all" and one filled "Show results"; Esc and a click outside close it | `#filters`, `#pickSheet` |
| Getting around | Phones: header with back arrow, menu on home, tabs; with the Cards home layout also a bottom bar (Home and the six categories, marks where you are; search is the round button above it) on home and the category lists. Desktop: the sidebar (always there, marks where you are), tabs and the toolbar on one line under the title | `components/desktopSidebar.js`, `components/phoneNav.js` |
| The search button (phones and tablets) | A round pink button with the white swrl logo (Search everything keeps the magnifier in the menu) bottom right on home and the category lists, above the bottom bar when it shows. Settings → "The search button": a menu of labelled round category buttons (and Search everything) stacked above it on a dimmed page (the default since 3.29.0); straight to Search everything; or a swirl (hold, slide to a category on an arc, let go; let go on the button for everything; a tap leaves it open; Enter opens it with the first category focused, Esc closes). Lands on that category's search with the cursor in the box | `components/quickAdd.js`, `model/quickAdd.js` |
| Changing a swrl's genres for myself | On the swrl page, a dashed "Edit genres" ("Edit cuisines" on Eat) chip after the genre chips, once it is on one of my lists; it opens a sheet (dialog on desktop) of removable chips, a text box with suggestions from my own genres in that category, and Save. Stored on my list entry, so it changes my filters and cards only. The filter sheet calls them "Cuisine" on Eat | `components/genreEditor.js`, `model/myGenres.js` |
| Where a show is on (Go) | On the swrl page, a "Where and when" block after the story: one grey rounded card per venue (name and town bold, address and postcode, then dates · performances · from £x in muted text), with a filled red "Book tickets" pill and an outlined "Map" pill, 44px, in one row; "This run has ended" once it has. Loaded live with the page, never saved | `buildShowVenues` in `components/swrlPageSections.js`, `.showVenue*` |
| Supporting the app | "Buy me a coffee": a pill in Buy Me a Coffee's own yellow `#FFDD00` with their cup logo (`img/bmc-logo.svg`) and dark `#0D0C22` text, on a line of its own above Privacy and Support at the foot of the phone menu and the desktop sidebar; opens buymeacoffee.com/mrkyle7 in a new tab | `.coffeeLink` |
| Small facts on a coloured tile | White pills with 13px bold dark text (`.sectionPill`): readable on every category colour, purple included | phone Cards home |
| A coloured bar with text | `setHeaderColour(colour)` picks white or dark text and icons by contrast (`model/contrast.js`); never set the header's colour directly | `components/headerColour.js` |
| Something clickable that is not a button | `makeKeyboardClickable(element, role)`: Tab reaches it, Enter and Space use it (cards, tabs) | `components/keyboard.js` |
| Seeing a cover properly | Tap the poster: it fills the screen on black (`components/imageViewer.js`), sharper copy swapped in when loaded; close button, tap, Esc or back closes it | `makeImageZoomable` |
| A new version, or new data | Never reload or reset the screen for it mid-use: data redraws in place; a new build opens next start, or when coming back to the app after 15+ minutes away (on the same screen, never over typing or an open sheet); a big change asks with a toast and an Update button; Settings → App version has Refresh (Update when there is one) | `updateCheck.js`, `swrlList.js` quiet refresh |
| Keeping why I added something | After "Add to list" on a search result (not elsewhere), a sheet (dialog on desktop): "Added X to your list", an optional note ("Only you"), my labels as chips plus a box for a new one, Save and Skip. It is already added; Skip, outside or Esc just close. The keyboard waits on phones; the cursor starts in the note on desktop | `components/addDetailsSheet.js`, `model/addDetails.js` |
| Adding from a web page | "Add from a link": cards for what we already have first ("You already have this"), then a white card with picture, Title box, six category choices in a 3x2 grid (dark ring and tint when picked), one line saying what we guessed, **Add to your list** (outlined "Add this page anyway" when the same thing is above) and "See it first". An empty search offers an outlined **Paste a link** | `views/addFromLink.js`, `#linkView` |
| Logging in | One sheet (a dialog on desktop), opened by the header's LOG IN, the sidebar's Log in and any action a signed-out visitor tries ("Log in to ..."): a filled **Log in with Google**, "or with your email", Email and Password boxes (48px, labels above), an outlined **Log in with email**, then "New here? Create an account" (adds Your name and "At least 6 characters", the title becomes "Create your account") and "Forgot your password?" (sends a reset link to the typed email), and Not now. Problems show in red under the form in plain words and clear when typing | `components/requireLoginScreen.js`, `model/emailAuth.js` |
| Telling people something happened | A toast at the bottom, a few words, the swrl's title in it ("Watching Past Lives"); after a quick action that can be taken back, an **Undo** button in the toast (`showToasterMessage(text, {action: {label, run}})`) | `components/toaster.js` |
| Adding something, fast | Every home and the sidebar have a one-tap way into Search everything with the cursor in the box: the search box on the Cards and desktop homes (`#homeSearch`), the header's search button on the Tiles home (`#headerSearch`), the round search button bottom right on phones, and Search in the desktop sidebar. All call `StateController.openSearchEverything()` | `views/stateController.js` |
| Switching views of one thing | Tabs under the header (Your list / Discover / Search; Later / In progress / Loved / Done) | `.tabs` |
| Which part of my list (inside a tab) | A segmented switch at the start of the list toolbar, not another row of tabs: a grey track with the part on show raised in white ("Later 32 · Watching 1 · Done 12": the middle word from `categoryWords`, each with how many, uncounted by filters). Beside it, under 1280px, Filter and Compact / Detailed keep only their icons (with `title`s), and on phones Compact / Detailed is one button to the view not on show, so it all stays one row at 360px with "Listening" and two-digit numbers | `#listStates`, `showListStates` in `components/listToolbar.js` |
| Nothing to show | A sentence saying what to do next, never just "No results"; when a filter is hiding things, say how many and offer a button that switches it on ("Show 3 on your list") | `#message`, `noSwrlsMessage`, `.inboxEmpty` (`emptyInboxMessage`) |
| Words that depend on the category | One helper, never written out again: `progressWords` (Watching, Start watching), the verbs in `model/activity.js` | `model/progress.js` |

## 3. Rules

**Size and touch**
- Reading text (overviews, messages, comments) 16px; secondary text 13-15px;
  nothing under 13px.
- Every control 44px tall and wide, chips and the toolbar's buttons included;
  8px between neighbouring targets.
- Rows of buttons and tabs line up: same top, same height, icons on one line,
  at 360px with the longest label in any category ("Start listening",
  "Mark as done", "Swrl to a friend").

**Colour** (keep the palette: hot pink, the six category colours, the blue)
- Text and icons that carry meaning reach 4.5:1 (3:1 at 24px, or 19px bold).
- Pink **text** on white, and pink behind white text, is `var(--swrl-pink-strong)`
  (`#d81b4f`, 5:1) or `#b3123f`, never `#FF2E63` (3.6:1). `#FF2E63` is for fills
  with large text (the header), the logo and accents. Muted text is
  `var(--text-muted)`; blue behind small white text is `var(--swrl-blue-strong)`.
- On green, orange, light blue, Eat's teal `#2A9D8F` and Go's red `#D9576B`, text is dark (`#222222`,
  4.2-8:1), as on the home tiles; white text on them fails (2.0-3.3:1). Teal
  text on white is `#1f6f66` (6:1). On Listen's purple
  `#b042f4` neither passes at small sizes (white 4.3:1, dark 3.7:1): only large
  text (24px, or 19px bold) goes on purple; small text sits on white.
  Go's own buttons with white text (Book tickets) use the deeper `#B83A4B` (5.6:1).
- The inbox and sidebar count badges sit on blue `#4990e2`: white text there is
  3.3:1, so use the darker blue `#1769d6` or bold 14px+.
- Never say something with colour alone: a state also has a word or a shape.
- Spotify's artwork is never cropped, covered or altered, and its full logo comes with any of its data (3.35.0): its covers use `object-fit: contain` (`data-artwork="whole"`), never `cover`. They are square, so they get a square box the poster's width (cards: 56px, 92px detailed, top-aligned with the title), never a tall box with grey bars; in poster rows the box keeps the 2:3 space so titles line up, and the empty top third is clipped (3.39.5). Detailed cards space their parts with margins, not `row-gap`, so empty rows add no blank space.

**Wording**
- Sentence case. A button is a verb and an object ("Add to your list",
  "Swrl to a friend", never a bare "Swrl").
- The verb fits the category: watch, read, listen to, play, eat at, see (from
  `model/categoryWords.js`, which owns every category word: "Booked" is Eat's
  and Go's "in progress", "ate there", "saw it", "Where should you eat?",
  "What should you see?").
- Toasts say what happened in under 40 characters and name the swrl.
- Words that work with a finger and a mouse: "Select", "Undo", "Remove", not
  "Tap to ..." in labels people see or hear on desktop.
- Plain words for ordinary people: no "entry", "status", "sync", "item".

**Text boxes**
- Every single-line text box is `type="search"` (except the login form's own
  name, email and password), whatever it is for: labels, genres, town, friends.
  Chrome on Android takes a lone `type="text"` box for a login username once the
  site has logins, and shows its password bar (key, card, pin) over the
  keyboard; `autocomplete="off"`, a search-like name and a second box in the
  form did not stop it (tested on a phone, 3.39.3). The browser's own clear
  "×" and search styling are hidden for all of them in `index.css`; give each
  an `enterkeyhint` (`done` unless it searches).

**Feedback and safety**
- Every tap answers at once (the button flips before the write finishes) and
  says so in a toast.
- Anything that loses something (Dismiss, Remove friend, Delete account) can
  be undone, or asks first; the opposite action is always one tap away.
- A signed-out visitor who taps an action gets the login sheet saying why
  ("to keep track of what you are watching").

**Phone**
- Design at 390px; check 360 and 430. Thumb reach: the main actions low or
  in the card, sheets from the bottom, one filled main action per view.

**Desktop (1025px and up): a website, not a stretched phone**
- Use the width: the sidebar, cards in a grid of columns, the swrl page in
  two columns. Nothing that people read runs wider than about 75 characters
  (about 720px); forms, settings and single cards keep a sensible width and
  sit in the content column, not edge to edge.
- Every row and grid still lines up, with the longest labels, at the widths
  where columns change (1025, 1280, 1440, 1920).
- Hover: every clickable thing changes on hover (a button steps, a card
  lifts, a link underlines) and the pointer is a hand. Icon-only buttons have
  a tooltip (`title`) saying what they do.
- Keyboard: everything can be reached with Tab in reading order and used with
  Enter or Space; a card opens with Enter; Esc closes sheets, dialogs and
  menus; the focus ring is always visible; a "Skip to content" link comes
  first, before the sidebar.
- Targets: 44px is still the goal (touch laptops and tablets use this
  layout); never under 32px for a control, and no link in a menu or footer
  under 24px tall.
- Dialogs instead of bottom sheets, centred, with the page dimmed behind.

## 4. Checking (measure, then look)

1. Run the app against the emulators (`swrl-testing`, "What does not").
2. On every screen the change touches, at 360, 390, 430, 1280 and 1440, run the
   functions in `audit.js` (in this folder) with `page.evaluate`: `AUDIT`
   reports small text, contrast, tap targets and button styles; `ROWS(selector)`
   checks a row lines up. Scroll and run again on long pages.
3. On desktop, also Tab through the screen: every control reached in order
   with a visible ring, cards open with Enter, Esc closes what is open.
4. Then look at every screenshot yourself, for what no script sees: does it
   read clearly to someone who has never seen the app, is the state obvious,
   is anything cut off, crowded or floating; on desktop, does it use the
   width like a website, or look like a phone screen made wide.
5. Say in the PR which journeys and widths you checked.

## 5. Known gaps (audit of 3.13.0, November 2026; fixed in 3.14.0 where ticked)

What `AUDIT`, a keyboard pass and a look found on 13 screens at 390 and 1280. Fix them when you
work nearby, or as their own change; tick them off here when fixed.

- [x] Category header bars: white title on green/light blue/orange, 2.5-2.7:1.
- [x] Desktop home: the Listen tile's count ("1 on your list", 15px dark on
      purple) is 3.7:1.
- [x] Inbox card actions "Reply", "Dismiss", "Mark as read" are `#FF2E63` text
      (3.6:1), three links of equal weight, and "Reply" is 39px tall. Inbox
      card buttons are 40px wide.
- [x] "Show results", "Pick three for me" / "Shuffle" and other `.sheetApply`
      buttons: white on `#FF2E63`, 3.6:1 at 16px.
- [x] Count badges (inbox, sidebar): white on `#4990e2`, 3.3:1; the sidebar's
      is 12px.
- [x] Grey hints `#808080` (settings option hints, inbox dates, friend search
      hint): 3.95:1.
- [x] "Friends" label on a swrler's page: green text on white, 2.7:1; "Remove"
      friend: blue on white 3.3:1 and 32px tall.
- [x] About page: the pink letters and "verb"/"noun" are `#FF2E63` text.
- [x] Tap targets under 44px: filter and picker chips (40px), the list
      toolbar's Filter / Compact / Detailed (40px), "Add label" (28px),
      the visibility lock (40px), "Delete my account…" (32px), sidebar
      "Privacy" / "Support" (15px) and "See all" on desktop home (19px),
      the phone menu button (24px), search fields (36-39px).
- [x] Two card styles: list cards are flat rows, inbox cards are bordered
      with a pink shadow and a different layout.
- [x] Phone home shows only the four category tiles: no counts, nothing in
      progress and no "Swrled to you", which desktop has. (3.17.0: the Cards
      home layout, the default since 3.23.0, has them; Tiles stays a choice on Settings.)
- [x] Phone header says "Swrl List 2"; the sidebar and everything else say
      "Swrl List".
- [x] Desktop: the Swrls inbox is one card stretched across the page (icons
      and actions at the far edges, the "Everyone" picker about 900px wide);
      it should use the list's grid of cards.
- [x] Desktop: detailed cards in a three-column grid squeeze five labelled
      buttons ("Swrl to a friend" wraps onto three lines); fewer columns or
      header-style pills for detailed view.
- [x] Desktop: Settings options stretch to about 1100px; keep them to the
      reading width. (Measured in 3.14.0: they are about 720px; the screenshot's
      scale misled. Measure, do not judge sizes from a 2x screenshot.)
- [x] Desktop: on the swrl page "Add label" sits alone in a wide empty band
      between the header and the two columns.
- [x] Keyboard: the Your list / Discover / Search tabs (and the swrler and
      inbox tabs) are `<a>` with no href, so Tab skips them; cards cannot be
      opened with the keyboard (only their buttons); Esc does not close the
      filter sheet; no "Skip to content" link (13 sidebar stops first).
- [x] Wording: on/off button labels say "Tap to undo" / "Tap to remove",
      which reads oddly with a mouse or a screen reader on desktop.
- [x] The category verbs are written out in four places
      (`model/share.js`, `model/activity.js`, `components/tonightPicker.js`,
      `model/progress.js`); one helper should own them. (3.24.0:
      `model/categoryWords.js`; only `server.js`, which cannot import it, keeps
      a copy of the verbs.)

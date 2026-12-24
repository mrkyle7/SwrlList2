# User journeys: where a change has to show up

Swrl List shows the same few facts (what is on my list, what I have started,
done or loved, what friends swrled me, what friends are into) on many screens.
A change to any of them is not finished until every journey below that shows
it has been updated and checked. **Before coding, go down this list, mark each
row "changes" or "not affected, because ...", and put that list in the PR.**

How to design and check each one: the `swrl-ux` skill.

Phone widths to check: 360, 390, 430. Desktop: 1280 (from 1025px the sidebar
layout applies). Check signed in, signed out (anonymous) and as a friend.

## My own swrls

| Journey | Where in the code | Notes |
| --- | --- | --- |
| Home tiles (counts per category; six, with Eat and Go: a 2x3 grid on phones, one row of six on desktop) | `views/homePage.js`, `model/listView.js` (`countsByCategory`, `inProgressByCategory`), `model/homeLayout.js` (`homeTileCounts`) | desktop shows the counts on the tile; phones with the Cards home layout (the default) show them as pills; phones with Tiles show the tiles only |
| Home "Swrled to you" strip (desktop, and phones with Cards) | `views/homePage.js` | |
| Home rows at the foot (desktop, and phones with Cards): Carry on, Loved by friends with your taste, Your best matches, Friends' recent activity; no friends: "better with friends" card; signed out: what Swrl List does + Log in | `components/homeStrips.js`, `model/homeStrips.js`, the builders in `components/categoryStrips.js` | across every category; each row only with something in it; a swrl shows in one row only (taste beats activity); redrawn only when the rows change, so scroll positions stay; not on the phone Tiles layout (the tiles fill the screen) |
| Phone bottom bar (Cards home layout) | `components/phoneNav.js`, `StateController._switchCategory` | home and the category lists only; keeps the tab when switching category; no Search item (the round search button does that) |
| Quick ways into search (home search box, Tiles header button, the round search button, sidebar Search) | `StateController.openSearchEverything`, `#homeSearch`, `#headerSearch` | the cursor lands in the box |
| The search button (bottom right, phones; menu or swirl per Settings) | `components/quickAdd.js`, `model/quickAdd.js`, `StateController.openCategorySearch` | home and lists only; the toast and list ends sit above it |
| "Added … to your list" toast with Undo | `components/buttons.js`, `components/toaster.js` | no Undo when adding cleared done |
| Your list: card order and sort | `views/swrlList.js` (`loadSwrls`, `sortListEntries`) | the chosen sort only (recently updated by default); nothing pinned |
| Your list: Later / Watching / Done switch | `model/listStates.js`, `showListStates` in `components/listToolbar.js`, `views/swrlList.js` | first in the list toolbar, signed in only, with how many in each (`listStateCounts`, not changed by filters); Later is on the list and not started, Watching the started (never on Later too), Done what I have done; kept when switching category, tab or filters; Pick for me only on Later; each part has its own empty message |
| Your list: card badges, my latest note, and quick buttons, compact and detailed | `components/swrl.js`, `components/buttons.js`, `#swrlButtons` in `www/index.html` | quick Start/Watching button is Your list only; the note line shows on every card of a swrl I have on a list (also inbox, search, a friend's page) |
| My own genres / cuisines (Edit genres on the swrl page; Cuisine in Eat's filter) | `components/genreEditor.js`, `model/myGenres.js`, `firebase/genres.js` (`genresFor` applies them), `components/swrl.js` (card chips) | only for swrls on my lists; never changes the shared swrl |
| Filter sheet and the count on the Filter button | `views/stateController.js` (`showFilters`, `applyFilters`, `_show*Filter`), `constants/Filter.js`, `model/listView.js` (`activeFilterCount`) | "In progress" left the sheet for Your list's switch; a filter that only means something on Your list must not be carried to Discover, Search or a swrler |
| "Can't decide? Pick for me" | `components/tonightPicker.js` | tile captions |
| Swrl page: header buttons and toggles (phone and desktop) | `views/swrlFullPage.js`, `#swrlPageButtons` | toggles must line up at 360px with the longest label |
| Eat and Go search: "Near me / In [town]" | `components/eatWhere.js`, `search/eatSearch.js`, `search/goSearch.js` | only on the Eat and Go searches (one shared choice); changing it searches again |
| Listen search: one list from Apple Music and Spotify | `search/listenSearch.js` (`ListenSearch`, `musicSwrl`, `useOwnedEntries`), `model/musicMerge.js` (`mergeResults`), `model/musicIdentity.js` | no source switch any more: both services are searched side by side and the same album is one result (title + artist); Spotify needs 3 letters and may take 2.5 s after Apple at most, otherwise the results show without it (never a warning; the swrl page finds it by title and artist); Search everything includes it; the search waits 900 ms for the typing to stop |
| Swrls with Spotify's data everywhere (cards, strips, picker, inbox, page, lists) | `components/artwork.js`, `constants/Attribution.js` (`attributionFor`), `model/musicMerge.js` (`hasSpotifyData`, `hasSpotifyArtwork`) | Spotify's logo credit wherever its data shows (a link, a saved Spotify id, or an older SPOTIFY id); its cover shown whole only when the cover is Spotify's (a joined swrl uses Apple's); the page links back ("Listen on Spotify") beside Apple Music's link |
| An album's or podcast's facts and track / episode list (Listen, both services joined) | `model/music.js`, `model/musicMerge.js`, `detailGetters/musicGetter.js`, `buildTrackList` in `components/swrlPageSections.js`, `detailFacts` in `model/swrlPage.js` | the page asks both services at once and merges: Apple's genres and cover, Spotify's tracks, both links; a swrl with only one service so far (or saved before the join) looks the other up by title and artist when opened and saves the result; the facts are saved with the swrl (`details.music`, with `appleId` and `spotifyId`), the lists only shown live; cards say Single / EP / Compilation (`swrlKind`) |
| A show's "Where and when" (Go) | `components/swrlPageSections.js` (`buildShowVenues`), `model/show.js` | venues live from Data Thistle, never saved; "This run has ended" after the last date |
| Search results cards | `views/searchResults.js` → `components/swrl.js` | every search shows my own matching swrls first (that category's only), even when the sources fail; Search everything then adds each source as it answers |
| Add from a link: pasted into any search box, or shared from another app (`/share`) | `views/openShare.js`, `views/addFromLink.js`, `search/linkLookup.js`, `model/linkPage.js`, `serverlib/linkPage.js` | title and category are guesses to check; "You already have this" / "We already know this one" / "Is it this?" cards come first; adding opens its page with the note and labels sheet; signed out: the login sheet; a page that cannot be read says so |
| Adding from search: the note and labels sheet | `components/addDetailsSheet.js`, `components/buttons.js` (`addAddButton`) | search results only; the home strip and inbox add without it |
| Discover: list (leaves out what is on my list or done) | `views/swrlList.js` | |
| Swrls inbox (For you) and Sent cards | `views/recommendations.js`, `components/recommendation.js` (list cards from the `#swrl` template) | the list card's poster and title, then the sender's whole message and three actions (Add to your list, Reply, More: read/unread, done, Dismiss with Undo); the list card's quick buttons are hidden there, so a change to them needs checking here; an empty For you says how many the Done / On my list filters hide, with buttons that tick them (`hiddenByInboxFilters`, `emptyInboxMessage` in `model/recommendation.js`) |
| Swrl to a friend (recommend screen) | `views/recommend.js` | |
| Labels, and notes (the Notes tab; stored as private comments) on the swrl page | `components/labels.js`, `components/privateComments.js`, `views/swrlFullPage.js` | |
| Settings (defaults: visibility, list view, page layout, phone home layout; AI & API tokens) | `views/settings.js`, `actions/apiTokens.js`, `model/apiTokens.js` | AI & API tokens: my tokens with Revoke (asks first), Make a token (name, what it may do), the new token shown once with Copy |
| Connecting an agent (OAuth) and Settings → Connected agents | `views/connect.js`, `screens/connectScreen.js`, `actions/connections.js`, `model/connect.js`, `serverlib/oauth.js` | `/connect/<id>`: who is asking, permissions (social unticked unless verified), Connect / Not now; signed out sees the login sheet first. Settings lists connected agents with Disconnect (instant); hidden while OAuth is off |
| An AI assistant changing my list (MCP, `/mcp`) | `serverlib/mcp.js`, `src/mcp/swrlLib.js` | writes my entries, labels, notes and recommendations with the app's own shapes (with a PAT or an OAuth sign-in, Settings → Connected agents), so every journey above shows them through the listeners like the app's own changes; no screen of its own |
| Logging in and out (Google, or email and password: log in, create an account, reset the password), and Settings → Delete my account | `components/requireLoginScreen.js`, `firebase/login.js`, `model/emailAuth.js`, `actions/deleteAccount.js` | one login sheet for the header, sidebar and every "Log in to ..." prompt; email accounts have no photo (people icon) and confirm Delete with their password |
| Keyboard on desktop (Tab order, Enter on cards and tabs, Esc, skip link) | `components/keyboard.js`, `views/stateController.js` | |
| An open or installed app getting the new build | `components/updateCheck.js`, `dist/version.json`, Settings → App version | checked once a minute while in use (downloaded at once); switched quietly at next start, or on coming back after 15+ minutes away (same screen, never over typing); asks first only after a release with `updateNotice`; Settings has Refresh / Update |
| Opening the app offline or on a slow connection | `firebase/bootCache.js`, `firebase/cacheFirst.js`, `www/sw.js` | the first screen from what the device has, then live data in place |
| A swrl's cover full screen | `components/imageViewer.js`, `views/swrlFullPage.js` | |

## Friends and other people

| Journey | Where in the code | Notes |
| --- | --- | --- |
| A swrler's page: tabs (Later, In progress, Loved, Done) | `views/swrlerList.js`, `#swrlerTabs` | the query must carry the visibility constraint; tabs must fit on one line at 360px |
| Swrl page: friends card (who has it, grouped) | `views/swrlFullPage.js` (`swrlersCard`, `swrlersCardSections`) | |
| Swrl page, Friends tab: the conversation on each recommendation ("X swrled you this" with Reply, "You swrled this to X" with Message) | `views/swrlFullPage.js` (`recommendationsToMe`, `recommendationsFromMe`), `components/recommendationReplies.js` (`addReplies`) | the same conversation as the inbox's Reply; it opens by itself when there is one and updates live; the listeners stop when the tab is redrawn or the page closes |
| Marking a swrl done that a friend recommended: the reply popup | `components/replySheet.js`, `model/replyPrompt.js`, `components/buttons.js` (`addDoneButton`) | every Done button goes through `addDoneButton`: list cards, search, strips, the inbox card and its More row, the swrl page; once per recommendation on this device; one box per sender, three at most, newest first |
| Discover: "Friends' recent activity" captions (and the strips' 12px inset, `scroll-padding-inline`) | `model/activity.js` (`activityCaption`), `components/categoryStrips.js` | |
| Discover: taste matches | `model/taste.js` | |
| Friends screen: requests, Your friends (faces by taste + Add a friend), Swrled to you, Loved by friends with your taste, Friends' recent activity, search, requests sent, Manage your friends (Remove) | `views/friends.js`, `components/friendsOverview.js`, `model/friendsOverview.js` | across every category; a swrl in one row only (Swrled to you, then taste, then activity); "Swrled to you" waits up to 4s for the inbox; the rows are redrawn only when they change, so scroll positions stay; no friends: the "better with friends" card, no rows |
| Push notifications (and where a tap lands) | `functions/messages.js`, `src/firebase/messaging-sw.js` (loaded by `www/sw.js`), `src/firebase/messaging.js` | a tap opens the installed app at the link's path |
| Shared links and their previews | `server.js`, `actions/shareSwrl.js` | |
| Sharing from another app into Swrl List | `model/share.js`, `search/sharedLink.js`, `shareRoute` in `index.js` | which links open a swrl and which search: `swrl-detail-getters` |

## Data and back end

| Journey | Where | Notes |
| --- | --- | --- |
| Entry shape and writes | `model/listEntry.js`, `model/listEntryWrite.js`, `actions/*` | other actions may need to clear or set the new field (done clears in progress) |
| Rules | `firestore.rules`, `test-rules/` | applied by hand: say so in the PR |
| Counts and other functions | `functions/` | |
| Account deletion, migration | `functions/deleteUserData.js`, `scripts/` | |
| Docs | `CLAUDE.md`, `.claude/skills/*`, `docs/*` | |

## Worked example: "in progress" (3.12.0–3.13.0)

3.12.0 covered the swrl page, the Your list badge and order, the friends card
and the activity caption. It missed the swrler page tab, a quick button on Your
list, a filter, the inbox badge, the home counts and the picker, which 3.13.0
added. Walking this table first would have caught all six.

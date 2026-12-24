---
name: swrl-detail-getters
description: Use when adding a new content source (new Type or new 3rd-party API) or when debugging existing integrations (TMDB, OpenLibrary, iTunes, BoardGameGeek). Covers the DetailGetter / Search / Category / Type wiring.
---

# Detail getters & content sources

A "Swrl" is any item the user might save. Items are grouped into:

- **Category** (`src/constants/Category.js`): `WATCH` (1), `READ` (2), `LISTEN` (3),
  `PLAY` (4), `EAT` (6; 5 is `ALL`)
- **Type** (`src/constants/Type.js`): `FILM`, `TV`, `BOOK`, `ALBUM`, `PODCAST`,
  `BOARDGAME`, `VIDEOGAME`, `RESTAURANT` (8)

There is also `ALL` ("search everything", `/search`): not a list, left out of
`Categories`, whose `AllSearch` (`src/search/allSearch.js`) runs every
category's search and interleaves the results; its filter offers every type.
A new Category's search must be added to `AllSearch` too. It hands results
over as they arrive (`search/progressive.js`, `runProgressively`, tested): the
sources answering within 400 ms of the first make one interleaved batch, and
each later source is added below, so nothing on screen moves.
`views/searchResults.js` shows matches from my own lists first in **every**
search (only that category's in a category search; `model/listMatches.js`),
skips swrls already showing, and keeps them on screen when the sources fail
(e.g. Play while BoardGameGeek is paused).

**Sharing to the app.** The manifest's `share_target` sends shares to `/share`
(`shareRoute` in `src/index.js`). `src/model/share.js` (pure, tested in
`test/share.test.js`) recognises a link (`recogniseLink`, the `SharedLink`
kinds) and `src/search/sharedLink.js` (`resolveSharedLink`) says where it leads:

| Link | Leads to |
| --- | --- |
| IMDb title, TMDB film/TV | the swrl (IMDb ids go through `/api/v1/tmdb/find/{ttId}`) |
| Open Library `/isbn/`, Amazon `/dp/<ISBN-10>` | the book, by ISBN (`item`) |
| Open Library `/works/`, `/books/` | the book, after looking up an ISBN |
| Apple Music album, Apple Podcasts | the album or podcast, by iTunes id (`item`), joined with its Spotify twin (`musicSwrl`) |
| BoardGameGeek / VideoGameGeek game | the game, by geek id (`item`) |
| Goodreads, Letterboxd, Steam | a search of Read / Watch / Play for the title in the address (`slugWords`) |
| Spotify album/show/episode/track | an album or show opens that very one, joined with its Apple Music twin (`spotifyItemOf`, `musicSwrl`); tracks and episodes, a Listen search for the title from `/api/v1/oembed/spotify` (server.js; Spotify's public oEmbed, no key, Spotify URLs only) |

**Any other page** (3.48.0, type `LINK` 10, in any category) opens "Add from a
link" (`views/openShare.js` → `views/addFromLink.js`; the MCP tool
`look_up_link` uses the same `search/linkLookup.js`). `serverlib/linkPage.js`
(`/api/v1/link`) reads what the page says about itself; `model/linkPage.js` (pure,
`test/linkPage.test.js`) guesses by weight: schema.org type, `og:type`, known
sites (`SITES`), dates, words in the address, title and description. To teach it a
site, add its host to `SITES`. `linkMatches` finds the same thing among my
entries, swrls saved from the page (`details.page.key`) or by title
(`details.page.titleKey`), and the category's source. `publicUrl` strips tracking
and private parameters: saved swrls are public. Steam links go here too while
BGG is paused.

`item` links use each Type's `DetailGetter` and its swrl-id prefix
(`ITEM_TYPES`). Words without a link become an `ALL` search,
without the sharing app's wording ("Check out … on Goodreads"). A manifest can
declare only one share target. To recognise another site, extend
`recogniseLink` and `resolveSharedLink`. How people use this, and the iOS
Shortcut stand-in: `docs/quick-add.md`.

Each **Category** owns a `Search` strategy; each **Type** owns a
`DetailGetter`. The pair drives: user searches → results list → user picks
one → details fetched → saved to Firestore.

## Contracts

### `Search` (`src/search/search.js`)

```js
class Search {
  /**
   * @param {string} query
   * @param {AbortSignal} signal
   * @param {number} id                   // caller-generated request id
   * @return {Promise<{id, results: Swrl[]}>}
   */
  run(query, signal, id) { ... }
}
```

- `results` are **partial** `Swrl`s — just enough for the results list
  (title, image, type, category, `swrlID`). Full details are fetched later
  by the `DetailGetter`.
- The `signal` is an `AbortController.signal` — honour it (pass to `fetch`);
  otherwise rapid typing piles up concurrent requests.
- The `id` is echoed back so stale responses (from earlier keystrokes) can
  be ignored.

### `DetailGetter` (`src/detailGetters/detailGetter.js`)

```js
class DetailGetter {
  /**
   * @param {string} id
   * @param {AbortSignal} signal
   * @param {number} searchId
   * @return {Promise<{id: number, details: Details}>}
   */
  get(id, signal, searchId) { ... }
}
```

One-shot: given a source-specific id (e.g. TMDB film id), return a full
`Details` object.

## `swrlID` convention

`swrlID` is the Firestore doc key (of `swrls/{swrlID}` and of every user's
`swrlers/{uid}/listEntries/{swrlID}`) and must be **deterministic and unique
across types**. The pattern is `<SOURCE>_<source-id>` (built in `src/search/*`):

- `TMDBMOVIE_<tmdbId>`, `TMDBTV_<tmdbId>` - films and TV (TMDB)
- `OPENLIBRARY-ISBN_<isbn>` - books (OpenLibrary)
- `MUSICALBUM_<words>_<hash>`, `MUSICPODCAST_<words>_<hash>` - **albums and podcasts (Listen), from either service or both**: built from what Apple Music and Spotify agree on, not a service's id (`model/musicIdentity.js`, tested). An album is its **title and artist** (lower case, accents and punctuation gone, " - Single"/" - EP" dropped, the artist a sorted bag of words so "A & B", "A, B" and "B and A" match); a podcast is its **title only** (Spotify's Development Mode no longer says who publishes a show). The words are for reading; the hash (cyrb53 of the whole key) is what makes it unique, and handles any alphabet. Two different podcasts with the same title cannot be told apart by id: the search keeps the second under its own service's id (`mergeResults`, `standalone`)
- `ITUNESALBUM_<collectionId>`, `ITUNESPODCAST_<collectionId>` (digits), `SPOTIFYALBUM_<albumId>`, `SPOTIFYSHOW_<showId>` (22 letters and digits) - **older ids**, from before Listen joined the services. They still work and are never rewritten. A search result for something I already have under one of them takes **that** id (`ownedMusicID`, fed by `useOwnedEntries(getListEntry)` in `views/searchResults.js`), so it is not added twice; friends' counts for old and new saves do not join (`scripts/migrate-music-ids.js` rewrites old entries, labels, notes, recommendations and shares to the new ids in three steps: copy, recount, cleanup; dry run unless `--apply`; planning in `scripts/lib/musicMigration.js`, tested)
- `GEEK<type.geekType>_<bggId>` - board games and video games (BGG)
- `GPLACE_<googlePlaceId>` - places to eat (Google Places)
- `DTEVENT_<dataThistleEventUuid>` - theatre and shows (Data Thistle)
- `LINK_<categoryId>_<words>_<hash>` - a web page (`linkSwrlID`): from its address without tracking, the category and the title, so correcting either makes another swrl and never changes someone else's

When two users save "the same thing", they must produce identical `swrlID`s:
that is how their list entries point at the single shared `swrls` doc (details
and counts).

## Existing integrations

| File | API | Notes |
| --- | --- | --- |
| `detailGetters/tmdbFilmDetailGetter.js` | TMDB + OMDb, via `server.js` `/api/v1/tmdb/*` and `/api/v1/omdb` | Merges ratings and plot from OMDb; works without it. |
| `detailGetters/tmdbTVDetailGetter.js` | TMDB via `/api/v1/tmdb/*` | |
| `detailGetters/openLibraryBookDetailGetter.js` | OpenLibrary | No key. |
| `detailGetters/geekDetailGetter.js` | BoardGameGeek XML API, via `server.js` `/api/v1/geek/*` | Both boardgame and videogame go through this. BGG needs a bearer token, held server-side. **Paused** (`BGG_PAUSED` in `server.js`) until BGG issues our key: the geek routes answer 503 at once without calling BGG, so Play searches fail fast and Search everything shows the other sources with a "Couldn't load board games or video games" toast. Set it to `false` once the key is in `BGG_API_TOKEN`. |
| `detailGetters/musicGetter.js` | Apple Music + Spotify | **The ALBUM and PODCAST getter** (`MusicDetailGetter`, `get(id, signal, searchId, known)`; the swrl page passes the saved details as `known`). It asks both services side by side for the ids in `known.music.appleId`/`spotifyId` (or, for an older swrl, the one the id's shape says: digits are Apple's, `isSpotifyId`), finds a missing twin by searching the other service for title + artist and keeping only a result with the same key (best effort), and returns `mergeMusic`: **links to both, genres from Apple, tracks from Spotify (Apple's if none), Apple's cover, Spotify's title/artist, the more exact date, EP/Compilation over Album, the newer episode list**. A service that does not answer this time keeps its saved link and id. It rejects only when neither answers. The single-service getters below are its parts. |
| `detailGetters/itunesAlbumGetter.js` | iTunes lookup via `/api/v1/itunes/lookup?entity=song&limit=200` | No key. The album and all its tracks: `details.music` (`model/music.js`, tested): kind (Album, Single, EP, Compilation from the name's " - Single" / " - EP" or `collectionType`), full release date, track count, total length, label (`copyright`), explicit, and the track list (number, disc when more than one, name, length, explicit). |
| `detailGetters/itunesPodcastGetter.js` | iTunes lookup (`entity=podcast`, and `entity=podcastEpisode&limit=10` side by side) | No key. `details.music`: episode count, latest episode date, explicit, and the 10 latest episodes (name, date, length); the page does without the episodes if that lookup fails. `server.js` allows `song`, `podcast` and `podcastEpisode` and a `limit` of 1 to 200. |
| `search/watchSearch.js` | TMDB search via `/api/v1/tmdb/*` | Handles both film + TV, plus `personID:` syntax. |
| `search/readSearch.js` | OpenLibrary | One request: `SEARCH_FIELDS` asks for isbn, author, year, cover and subjects, and `booksFromSearch` builds the cards from them (no lookup per book; the swrl page fetches full details). Must request `isbn` explicitly — search no longer returns ISBNs by default. |
| `search/listenSearch.js` | iTunes **and** Spotify, one list | `ListenSearch.run` searches Apple Music (albums, plus the track-search extra below; podcasts) and Spotify (albums, shows) side by side and joins them (`model/musicMerge.js`, `mergeResults`: the lists taken turn and turn about, the same title + artist one result at the place it first appears, repeats dropped). Each result is one `Details` (`mergeMusic`) with one swrlID (`musicSwrl`/`swrlOf`), so it is the same swrl whichever services found it. Apple's `entity=album` search **misses some albums** (The Dear Hunter's *Antimai*), so the albums source also runs a track search (`entity=song`) and keeps the albums whose artist and title contain every typed word (`model/itunesAlbums.js`, tested); that is extra and its failure is ignored. Spotify is skipped under 3 letters (its search answers 10 results and shares a quota), and if it has not answered 2.5 s (`SPOTIFY_GRACE_MS`) after Apple Music it is left out of this list (the swrl page finds it later). Either service failing leaves the other's results with no warning; only when both fail for albums (or podcasts) does the search say `failed`. The Apple conversions are `model/appleMusic.js`. |
| `search/playSearch.js` | BGG via `/api/v1/geek/*` | Boardgame + videogame combined; details fetched in one batched `thing` call. |
| `search/eatSearch.js` | Google Places Text Search via `/api/v1/eat/search` | Restaurants, cafés, takeaways, pubs and bars by name or cuisine, near me (by distance) or in a town or city ("pizza in London"), from `components/eatWhere.js` (the "Near me / In [London]" row on the Eat search, remembered per device). **Not in Search everything**: each Google search costs. Search asks only for id, name, short address, location and types, so cards show a stock photo for the cuisine, or with no cuisine `img/place-placeholder.svg` (Eat's icon on teal, never a photo that could pass for the place). `model/restaurant.js` (tested) maps places to Details with a `place` object (kind, area, address, lat/lon, photo credit), cuisines (from `*_restaurant` types) as `genres`, and a Google Maps link. |
| `detailGetters/googlePlaceGetter.js` | `/api/v1/eat/place` | One place by id when its page opens: the description (`placeDescription`: Google's editors' `editorialSummary`, which few places have, then Gemini's `generativeSummary` or `reviewSummary` with the "Summarized with Gemini" note shown as a Description fact, then a plain line such as "Pizza restaurant in Soho"; all three Google fields are one tier, the dearest, 1,000 free a month; if Google refuses the AI fields the server asks again without them) and one photo (`photo.uri`, from Place Photos with `skipHttpRedirect`, with its author, shown as a "Photo" fact as Google asks). Those replace the stock photo and are saved with the swrl. |
| `search/listenSearch.js` (Spotify half), `detailGetters/spotify*Getter.js` | Spotify Web API via `/api/v1/spotify/search`, `/album`, `/show` (`serverlib/spotify.js`) | Searched together with Apple Music in every Listen search and in Search everything (the old Apple/Spotify switch and the profile `musicSource` are gone; the field is ignored if a profile still has it). **Development Mode limits** (Feb 2026): the app owner needs Premium, search answers 10 results at most (so 3 letters and a 900ms pause before searching, one album and one show request each), no batch endpoints, no `popularity`/`label`/`publisher`, and a request quota shared by the developer's apps; a 429 makes the server hold off (`Cooldown`: 1 minute, 15 for the quota) and answer 503 at once, and 503s (and a missing key) just leave Spotify out of the list, with no message. Auth is the client credentials flow (`TokenCache`, one token an hour). An album page also asks for its first artist's genres (an album has none). Its answer also brings the tracks (`trackList`: number, disc, name, length, explicit), the release date as precise as Spotify knows it (`released`: day, month or year), and the label from the ℗ copyright line (the `label` field is gone in Development Mode); a show's brings `explicit` and its 10 latest episodes (`episodeList`). Search results have neither list. Both become `details.music` like Apple's (`spotifyAlbumMusic`, `spotifyShowMusic`). Answers cached 1 hour. **Terms**: its full logo (`img/spotify-logo.svg`, hosted, 28px high) with any of its data (`SPOTIFY_ATTRIBUTION`, `attributionFor(swrl)`), a "Listen on Spotify" link back, and Spotify artwork whole (`data-artwork="whole"`, `components/artwork.js`: contain, never cover). A joined swrl has both links and Spotify's logo (`hasSpotifyData`); its cover is Apple's (600px, fills the poster), so only a swrl whose cover is Spotify's (`hasSpotifyArtwork`) is shown whole. |
| `search/goSearch.js` | Data Thistle `/v1/events` via `/api/v1/go/search` | Go (category 7, type SHOW 9): plays, musicals, comedy, dance, opera, panto, cabaret. By title (`name`, a substring) or, when the words are a kind of show ("musical", "comedy"), by tag; in a town or near me (the same `components/eatWhere.js` row as Eat); the next twelve months. Data Thistle's `tags` means all of them, so the server keeps only shows (`SHOW_TAGS`). At least 3 letters and a 900ms pause before searching, and **not in Search everything**: the free plan is 1,000 requests a month. `model/show.js` (tested) maps events to Details with a `show` object (kind from the tags, first venue and town, venue count, run start/end, photo credit), the other tags as genres, `img/show-placeholder.svg` when there is no picture, and Website / Book tickets links. The API has **no cast or actors**. |
| `detailGetters/dataThistleEventGetter.js` | `/api/v1/go/event?id=` | One event when its page opens: the full description and every venue (address, postcode, dates, performances, booking link, lowest price) for "Where and when" (`buildShowVenues` in `components/swrlPageSections.js`). Venues are Data Thistle "Place Data", which its terms allow only as part of a live listing for a future event: `Details.toJSON` leaves `show.venues` out, so they are never saved, and the block says "This run has ended" once it has. |

## Adding a new Type

1. **Pick the Category** it belongs to (or propose a new one — bigger change).
2. **Write the DetailGetter** in `src/detailGetters/myThingGetter.js`,
   extending `DetailGetter`. Return a populated `Details` instance.
3. **If the source has a new search endpoint, extend the Category's Search**
   — e.g. adding "audiobooks" to LISTEN means updating `listenSearch.js` to
   merge iTunes albums + iTunes podcasts + your new source via `zip()`.
4. **Register the Type** in `src/constants/Type.js`:
   ```js
   export const MYTHING = new Type(<nextId>, 'MYTHING', 'my thing', null,
     new MyThingGetter());
   ```
5. **Add a `WhereFilter`** in `src/constants/WhereFilter.js` so users can
   filter their list by this type.
6. **Add the filter to the Category** in `src/constants/Category.js`
   (`typeFilters` array).
7. **Add an image** for the type under `www/img/` if you want it in the UI.
8. **Update the tests** in `test/swrl.test.js` to
   include a `fromFirestore` round-trip for the new type.

## Adding a new Category

Rare — the categories map onto a real-world "verb" (Watch/Read/Listen/Play/Eat/Go).
Eat (3.24.0) and Go (3.33.0) are the worked examples. If you really need one:

1. Write a new `Search` subclass in `src/search/`.
2. Add the `Category` in `src/constants/Category.js`.
3. Extend `Categories` array and `categoryFromId`.
4. Add menu entry + icon in `www/index.html` + CSS.
5. Update `src/views/homePage.js` category buttons (the `.section` tiles in `www/index.html`, with their `.sectionCount` and `.sectionPills`), the desktop sidebar and the phone bottom bar `#phoneNav`.
6. Give it words in `src/model/categoryWords.js` (and the verb in `server.js`'s
   `VERBS` for link previews), a colour that passes with dark text, the route in
   `src/index.js`, `server.js` `appRoutes` and `www/sw.js`, a manifest shortcut,
   `ALL`'s type filters and `AllSearch`, and the home grids' CSS (desktop
   columns; the Cards grid's last tile).

## API-key hygiene

No API key lives in `src/`. Sources that need one (TMDB, OMDb, BGG) are called
through a route in `server.js` that reads the key from an environment
variable; the client calls it with a root-relative URL (`/api/v1/...`). To
add a keyed source:

1. Add a route under `/api/v1/` in `server.js` that validates its parameters
   and builds the upstream URL itself (use `relay()`; never forward an
   arbitrary path).
2. Add the variable name to `secrets` in `terraform/variables.tf` and to the
   "Sync secrets" step in `.github/workflows/deploy.yml`.
3. Document the GitHub secret in `terraform/README.md`.

Keyless sources (Open Library, iTunes) are still called directly from the
client.

## Attribution

TMDB, BoardGameGeek, Google Places and Data Thistle require a visible credit wherever their data is shown
(Google's is in words, "Google Maps", an `Attribution` with no logo; a Google
photo's author is credited on the swrl page. Data Thistle's terms ask for
its logo (https://www.datathistle.com/logos/: hosted by us, `www/img/datathistle-logo.svg`,
the navy one; never loaded from their servers), a link to datathistle.com,
"Add or update an event", and "© <this year> Data Thistle": the `Attribution`'s
`notice` can be a function for the year and `extraLinks` for the second link).
`src/constants/Attribution.js` defines each one (logo, link, any required
wording); a `Type` and a `Category` each take an optional `attribution`, and
`components/attribution.js` renders it at the end of the list, at the end of
the search results, and at the bottom of the Swrl page. It must go *inside*
the view's scrolling container (`appendAttribution(list, ...)`), and only
when there is data to credit: the views are absolutely positioned, so an
element placed beside one is drawn on top of it. A new source with attribution terms needs an `Attribution`
there, passed to its `Type` (and to the `Category` if every type in it uses
that source). Don't recolour or redraw provider logos.

## Common pitfalls

- **Stale responses.** Always honour the `signal`; always return the `id` so
  the caller can discard out-of-order responses.
- **Image URLs expire / change.** Build them from a constant prefix +
  source id; don't store full CDN URLs if the API gives you a path.
- **A getter must reject when the source has no data** — never resolve with
  placeholder details. `swrlFullPage` writes whatever a getter resolves with
  over the saved Swrl in Firestore.
- **BGG returns XML**, not JSON — see `geekDetailGetter.js` for the DOM-parsing
  pattern.
- **iTunes ratings / review counts are not in the search endpoint** — the
  detail getter fetches them separately.

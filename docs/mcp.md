# The MCP server: letting an AI assistant manage your Swrl List

Since 3.43.0, Swrl List has a [Model Context Protocol](https://modelcontextprotocol.io)
server at `https://swrl-list.com/mcp`, so a person's own AI assistant can
search, read and change their list for them, with a personal access token
they make on **Settings → AI & API tokens**.

## Connecting an assistant

1. Settings → AI & API tokens → Make a token: give it a name and choose what
   it may do. The token (`swrl_pat_` and 64 hex characters) is shown **once**,
   with Copy.
2. In the assistant, add a remote MCP server: URL `https://swrl-list.com/mcp`
   (Streamable HTTP), header `Authorization: Bearer swrl_pat_...`.
3. Revoke the token on the same screen when it is no longer needed, or if it
   gets out. It stops working at once.

## Scopes and tools

| Scope (Settings words) | Tool | What it does |
| --- | --- | --- |
| `swrls:read` (See your list) | `search_media` | Searches a category (`Watch`, `Read`, `Listen`, `Play`, `Eat`, `Go`) with the app's own search code. Eat and Go need `where` (a town or city, or `lat,lon`). Results carry the `swrlID` the other tools take, and whether it is on my list. |
| | `get_my_list` | My list, most recently changed first; filters: `category`, `status` (`Later`, `In progress`, `Done`, `Loved`), `labels` (all of them), `swrledToMe`, `limit` (50, at most 200). |
| | `pick_three_for_me` | The app's Pick for me: three from Later, at random, swrls from friends three times as likely (`SWRLED_WEIGHT` in `src/model/taste.js`); narrow by `category`, `type`, `labels`, `swrledOnly`. |
| `swrls:write` (Add and change) | `add_swrl` | Puts a swrl on my list (Later) with my default visibility, optionally a private note and labels. Something already on the list keeps its status. |
| | `update_swrl_status` | `Later`, `In progress`, `Done`, `Loved`, `Not loved` (the same flags as the app's buttons), and/or a new private note. |
| `swrls:social` (Swrl to friends) | `list_friends` | My friends' ids and display names (never email). |
| | `swrl_to_friend` | Recommends a swrl to friends (by id or exact display name) with an optional message. Annotated `destructiveHint: true`, so clients ask before sending; at most 50 a day. |

A token only lists, and may only call, the tools its scopes allow.

## Security boundaries

- **Tokens:** 32 random bytes. Only the SHA-256 is stored, as the id of
  `apiTokens/{sha256}`: `{ uid, label, scopes, createdAt, lastUsedAt, revoked }`.
  `firestore.rules` deny every client read and write of `apiTokens`. At most 20
  active tokens per person. `lastUsedAt` is written at most every 10 minutes.
  Making, listing and revoking (`/api/v1/tokens`) needs a Firebase ID token of a
  signed-in, non-anonymous user; a personal access token cannot make tokens.
- **The server bypasses the rules** (firebase-admin), so `serverlib/mcp.js`
  enforces them: every path comes from the token's uid (`pathsFor`); no tool
  takes a uid (extra arguments are dropped by the schemas); swrl ids must match
  `SWRL_ID` before they go in a path; friends come from the caller's own
  friends list.
- **No details from the assistant:** `add_swrl` takes only a `swrlID` and saves
  what `search_media` found (kept in `swrlers/{uid}/mcp/searchResults`) or what
  is already saved. A shared `swrls/{id}` doc's existing details are never
  replaced, and no write to it carries counts or uids.
- **Limits:** 120 requests a minute per token; 50 swrls to friends a day per
  person (both in memory, per instance); the third-party daily caps apply as
  for the app (searches go through the same `/api/v1/*` routes over loopback).
- **Account deletion** removes the person's tokens (`functions/deleteUserData.js`)
  and the search results with the rest of `swrlers/{uid}`.

## How it is built

- `serverlib/auth.js`: tokens, `requireFirebaseUser`, `requirePat`, `tokenRoutes`.
- `serverlib/mcp.js`: the tools and `mcpRouter`, a fresh `McpServer` and a
  stateless `StreamableHTTPServerTransport` (`enableJsonResponse`) per POST;
  GET and DELETE answer 405.
- `src/mcp/swrlLib.js`: the app's searches, list states, labels, picker and
  write shapes, built by webpack into `dist-server/swrlLib.cjs` with
  `src/mcp/loopbackFetch.js` in place of `fetch`. Board and video games stay
  unavailable while `BGG_PAUSED` is set (and would need an XML parser in Node
  once it is lifted: `geekDetailGetter.js` uses `DOMParser`).
- Listen searches give the shared music ids (`MUSICALBUM_...`); a swrl someone
  saved under an older Apple or Spotify id is not matched to it here, as the
  app's search does with `useOwnedEntries`.
- Tests: `test/auth.test.js`, `test/mcp.test.js`, `test/apiTokens.test.js`,
  and the `apiTokens` case in `test-rules/`.

## Owner steps (once)

1. **Publish `firestore.rules`** in the Firebase console (the `apiTokens`
   block). Until then the catch-all already denies `apiTokens`, so nothing is
   exposed in the meantime.
2. **Terraform** gives the Cloud Run account `roles/datastore.user`
   (`terraform/app.tf`, applied by the deploy). Until that has applied, the
   token routes and `/mcp` answer 503.
3. Redeploy the Cloud Functions (the deploy does it): account deletion then
   removes tokens too.

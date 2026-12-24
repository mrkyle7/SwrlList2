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

### Signing in with OAuth (3.44.0, off until the owner turns it on)

An agent can instead sign in with **OAuth 2.1 + PKCE** (and **Poppy**, the
Personal Agent Protocol), with no token to copy. The authorization server is
`oidc-provider` mounted at `https://swrl-list.com/oauth` (`serverlib/oauth.js`):

- **Any agent may connect.** There is no allowlist. A client is identified by a
  Client ID Metadata Document (its `client_id` is an https URL, fetched with an
  SSRF guard and a per-IP rate limit); there is no dynamic registration. Auth
  methods are `none` (public PKCE clients) and `private_key_jwt` (Poppy agents).
- The agent opens `/oauth/auth`; the person lands on the SPA's **Connect an
  agent** screen (`/connect/<uid>`, `views/connect.js`), logs in if needed, sees
  who is asking and what for, ticks the permissions and presses Connect.
  `swrls:social` starts unticked unless the agent is on
  `OAUTH_VERIFIED_AGENT_HOSTS` (a "Verified" badge, never a gate), and an
  unverified agent needs a second confirm for it.
- **Device sign-in** (RFC 8628, `/oauth/device/auth`): for agents that cannot
  open a browser, such as Muse. The person types a short code on a server-
  rendered page, then lands on the same Connect screen.
- Access tokens are `at+jwt`, ES256, 15 minutes, audience `https://swrl-list.com/mcp`
  (the only resource), carrying `grant_id`. Refresh tokens last 30 days and
  **rotate on every use** (reuse revokes the grant).
- State is in `oauthArtifacts/{Model:id}` (`serverlib/oauthAdapter.js`), server
  only. **Settings → Connected agents** lists grants and Disconnect revokes the
  grant at once (`/api/v1/connections`, `serverlib/connections.js`).
- **`/mcp` takes both kinds of token** (3.45.0, `serverlib/mcpAuth.js`). A
  `swrl_pat_` token works as before. A JWT is checked for ES256, `typ at+jwt`,
  our issuer, `aud` exactly the `/mcp` URL and expiry, and then **its grant is
  looked up on every request** (`Grant` and `GrantInfo` must both exist and name
  the same person and agent), so Disconnect works at once. Nothing is ever read
  from the caller but the token: `req.uid`, `req.scopes` and the rate-limit keys
  come from its claims, so the tools do not know which kind it was.
- **Poppy agents** (grant `kind: poppy`, i.e. signed in with `private_key_jwt`)
  must also send `Poppy-Session` (`serverlib/poppySession.js`): a session JWT
  signed by a key that a delegation JWT carries (`poppy_dlg`), the delegation
  signed by a key in the agent's own `jwks_uri` (fetched with `serverlib/safeFetch.js`:
  https only, no redirects, every resolved address public, 64 KB, 5 s). Checked:
  typs, ES256 (delegation ES256 or PS384), `iss` = the agent, `aud` = `https://swrl-list.com`
  or our issuer, `htm`, `htu` = the `/mcp` URL, `iat` within a minute, `ath`
  = SHA-256 of the access token, a `jti` only once, one `sub` per delegated key
  (the `sub` is the agent's own ID for its user, not ours). A session signed
  directly by a published key is refused. Public PKCE clients need none.
- **Answers:** 401 `invalid_token` (with `resource_metadata`); 400 `invalid_session`
  / `version_unsupported` for Poppy-Session problems (400, so the agent keeps its
  token); 403 `insufficient_scope` with `scope="..."` when an OAuth caller calls a
  tool its scopes lack (PATs keep the older error result). The 401 challenge
  carries `resource_metadata` only while `OAUTH_ENABLED` is true (PR 3 publishes
  that document); with it off, nothing about `/mcp` changes.
- Poppy conformance checks (3.46.1): a Poppy agent's client assertion must have
  `aud` exactly the issuer (the library alone also takes the token endpoint URL);
  a Poppy agent asking for no scope or an unknown one is refused with
  `invalid_scope` (public MCP clients still get `swrls:read` by default);
  `Poppy-Version` must be present and `1.x` or the answer is 400
  `version_unsupported`; a 401 with no token names the scope needed
  (`scope="swrls:read"`, or the called tool's). `test/oauth.test.js` runs a
  `private_key_jwt` agent from sign-in through refresh to `/mcp`.
- Device Sign-In applies the same scope rule (3.47.0): a Poppy agent asking for
  no or unknown scopes gets `invalid_scope` from `/oauth/device/auth`, before any
  code is shown.
- **Poppy Sessions** (3.47.0): a Session is (agent, `sid`, the agent's user ID).
  The first request with a new one starts it, stored as
  `oauthArtifacts/PoppySession:<sha256>` with `accountId`, `clientId`,
  `lastUsedAt`, `ended`, `expiresAt` (same TTL policy). It ends after 24 hours
  without use; using it with another account's token ends it at once (5.4).
  Either way the answer is 400 `session_ended`, remembered for 7 days, and the
  agent starts a new `sid`. Records are cached per instance for a minute and
  `lastUsedAt` is written at most every 10 minutes. Account deletion removes them
  (by `accountId`).
- Limits per minute: 120 per grant or token, 120 per Poppy session, 1000 per
  agent, 300 per person (in memory, per instance).
- **Discovery** (3.46.0, `serverlib/discovery.js`): public, GET, CORS `*`, and
  **404 while `OAUTH_ENABLED` is not true**, so turning that variable on is the
  switch that advertises Swrl List to agents. `/.well-known/poppy.json`
  (organization, the three scopes with Poppy scope hints, the MCP API; no
  `auth.issuer`, there is one authorization server), `/.well-known/oauth-protected-resource`
  (resource = `https://swrl-list.com`), `/.well-known/oauth-protected-resource/mcp`
  (resource = the `/mcp` URL; our 401 points here) and
  `/.well-known/oauth-authorization-server/oauth` (RFC 8414: `protected_resources`,
  `revocation_endpoint`, device endpoint, `private_key_jwt` with ES256 and PS384,
  PKCE S256, `client_id_metadata_document_supported`). DPoP is switched off in the
  provider and a token with a `cnf` claim is refused on `/mcp`, since we do not
  check proofs. `test/oauth.test.js` checks the published endpoints against the
  real provider's own metadata.

## Scopes and tools

| Scope (Settings words) | Tool | What it does |
| --- | --- | --- |
| `swrls:read` (See your list) | `search_media` | Searches a category (`Watch`, `Read`, `Listen`, `Play`, `Eat`, `Go`) with the app's own search code. Eat and Go need `where` (a town or city, or `lat,lon`). Results carry the `swrlID` the other tools take, and whether it is on my list. |
| | `look_up_link` | Any web link (an exhibition, event, article, shop or film page): reads the page, guesses its category and title, and gives a `swrlID` for it, plus `alreadyKnown` (the same thing on my list, saved by others, or in our sources) and `next`, what to do. Links our sources know (IMDb, Apple Music, ...) answer `bestMatch`. Adds nothing. An optional `category` corrects the guess. Eat and Go sources are only asked when the page names a town. |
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
  what `search_media` or `look_up_link` found (kept in `swrlers/{uid}/mcp/searchResults`) or what
  is already saved. A shared `swrls/{id}` doc's existing details are never
  replaced, and no write to it carries counts or uids.
- **Links:** `look_up_link` takes only an address and a category. The page is read by
  our own `/api/v1/link` (public https addresses only, checked on every redirect),
  and its title and details come from the page, so an assistant cannot make them
  up; a corrected category is a different `swrlID`, so nobody else's swrl changes.
  Page text is other people's words: it is returned as data only.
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
- `serverlib/discovery.js` (the `/.well-known` documents).
- `serverlib/mcpAuth.js` (PAT or OAuth, 401/400/403), `serverlib/poppySession.js`,
  `serverlib/safeFetch.js`.
- Tests: `test/discovery.test.js`, `test/mcpAuth.test.js`, `test/auth.test.js`, `test/mcp.test.js`, `test/apiTokens.test.js`,
  and the `apiTokens` case in `test-rules/`.

## Turning OAuth on (3.44.0)

1. `node scripts/generate-oauth-keys.js` prints `OAUTH_JWKS` and
   `OAUTH_COOKIE_KEYS`; add both as GitHub Actions secrets (the deploy copies
   them to Secret Manager). Nothing is written to disk.
2. Terraform apply: Cloud Run memory is now 512Mi, and the two secrets are wired.
3. Publish `firestore.rules` (the `oauthArtifacts` block, deny all).
4. Create a Firestore **TTL policy** on `oauthArtifacts.expiresAt`.
5. Set terraform `oauth_enabled = true`; optionally `oauth_verified_agent_hosts`.
   This is the switch: it publishes `poppy.json` and the other discovery documents.
   Check `https://swrl-list.com/.well-known/poppy.json` afterwards, then try an agent.
   A bad `OAUTH_JWKS` makes `/oauth` answer 503 while the site keeps working.

## Owner steps (once)

1. **Publish `firestore.rules`** in the Firebase console (the `apiTokens`
   block). Until then the catch-all already denies `apiTokens`, so nothing is
   exposed in the meantime.
2. **Terraform** gives the Cloud Run account `roles/datastore.user`
   (`terraform/app.tf`, applied by the deploy). Until that has applied, the
   token routes and `/mcp` answer 503.
3. Redeploy the Cloud Functions (the deploy does it): account deletion then
   removes tokens too.

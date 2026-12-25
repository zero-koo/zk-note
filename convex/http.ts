// convex/http.ts
//
// The deployment's HTTP surface. Four things live here:
//
// - Convex Auth's routes under `/api/auth/*`, so that Google can redirect the
//   browser back to `https://<deployment>.convex.site/api/auth/callback/google`
//   with the authorization code (ADR-0007). Google is configured with that URL
//   as the redirect URI, so removing these routes breaks sign-in on every
//   platform. They run before any 사용자 exists — sign-in is what creates the
//   record owner resolution reads — and touch only the auth tables.
// - `/files/`, where an agent reads and sends the bytes of an 첨부 (ADR-0041).
//   The address says whose they are, by a secret in it given out by a tool (see
//   `fileRoutes.ts`).
// - `/mcp`, the route agents reach 태스크 through with an API 토큰 (ADR-0020).
//   It resolves no 소유자 itself: every read and write goes through an
//   `agentQuery`/`agentMutation`, which resolves one from the token (see
//   `mcp.ts`). It takes POST only; the stream a GET would open and the
//   session a DELETE would end do not exist on a stateless server.
// - `/google-calendar/callback`, where Google sends the browser back to with
//   its answer about the 사용자's calendars (ADR-0049). It connects nothing: the
//   소유자 does, by handing the app what the browser came back with.
//
// WRAPPER NOTE (ADR-0002): a new route needs its own answer for how it
// resolves the 소유자, and `owner.test.ts` will make it say so.

import { httpRouter } from "convex/server";
import { auth } from "./auth.ts";
import { FILES_PATH, readFile, takeFile } from "./fileRoutes.ts";
import { CALLBACK_PATH } from "./googleApi.ts";
import { googleCallback } from "./googleJobs.ts";
import { mcp, mcpMethodNotAllowed } from "./mcp.ts";

const http = httpRouter();

auth.addHttpRoutes(http);

http.route({ path: "/mcp", method: "POST", handler: mcp });
http.route({ path: "/mcp", method: "GET", handler: mcpMethodNotAllowed });
http.route({ path: "/mcp", method: "DELETE", handler: mcpMethodNotAllowed });
http.route({ pathPrefix: FILES_PATH, method: "GET", handler: readFile });
http.route({ pathPrefix: FILES_PATH, method: "POST", handler: takeFile });
http.route({ path: CALLBACK_PATH, method: "GET", handler: googleCallback });

export default http;

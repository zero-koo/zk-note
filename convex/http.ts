// convex/http.ts
//
// The deployment's HTTP surface. It exists for exactly one reason: Convex Auth
// needs public HTTP routes under `/api/auth/*` so that Google can redirect the
// browser back to `https://<deployment>.convex.site/api/auth/callback/google`
// with the authorization code (ADR-0007). Google is configured with that URL as
// the redirect URI, so removing these routes breaks sign-in on every platform.
//
// WRAPPER NOTE (ADR-0002): the routes registered here are the library's, not
// ours, and they run before any 사용자 exists — sign-in is what creates the
// record owner resolution reads. They touch only the auth tables. This file
// declares no route of its own; if it ever does, that route needs its own
// answer for how it resolves the 소유자, and `owner.test.ts` will make it say so.

import { httpRouter } from "convex/server";
import { auth } from "./auth";

const http = httpRouter();

auth.addHttpRoutes(http);

export default http;

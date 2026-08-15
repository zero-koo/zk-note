// convex/auth.config.ts
//
// Tells the Convex deployment which JWT issuer to trust (ADR-0007).
//
// Under Convex Auth the issuer is the deployment's own HTTP Actions origin —
// it mints and signs the app's access tokens itself with the RS256 key pair in
// the JWT_PRIVATE_KEY / JWKS environment variables. Google never issues a token
// that reaches `ctx.auth`; it only authenticates the user at the far end of the
// OAuth handshake, which Convex Auth completes server-side.
//
// `CONVEX_SITE_URL` is set by the platform on every deployment, so nothing here
// is per-environment.

export default {
  providers: [
    {
      domain: process.env.CONVEX_SITE_URL,
      applicationID: "convex",
    },
  ],
};

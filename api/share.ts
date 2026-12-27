/**
 * Takes a text shared from another app where no service worker did: there is none yet, or it is of a version before it
 * could (ADR-0056). The page it answers with keeps the text on the device, as the worker does, and opens 적기.
 *
 * The text only passes through. It must never be logged, nor put in an address, which Vercel logs.
 */

/** This must match that of the same name in src/lib/shared.ts. */
const SHARED_CACHE = "zk-note-shared";

export async function POST(request: Request): Promise<Response> {
  const form = await request.formData().catch(() => new FormData());
  const [title, text, url] = ["title", "text", "url"].map((name) => {
    const value = form.get(name);
    return typeof value === "string" ? value : "";
  });
  const nonce = crypto.randomUUID();
  return new Response(pageFor(JSON.stringify({ title, text, url }), nonce), {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

/** `json` is another app's text. Without a `<` nothing in it can end the element it is in. */
const pageFor = (json: string, nonce: string): string => `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>ZK-Note</title>
<style nonce="${nonce}">body{font:16px/1.6 system-ui;padding:20px}textarea{box-sizing:border-box;width:100%;height:60vh;font:inherit}</style>
</head>
<body>
<noscript>공유한 글을 받으려면 JavaScript 를 켜고 다시 공유해 주세요.</noscript>
<main id="failed" hidden>
<p role="alert">공유한 글을 이 기기에 두지 못했습니다. 글을 복사해 두고 다시 공유해 주세요.</p>
<textarea id="text" aria-label="공유한 글" readonly></textarea>
</main>
<script type="application/json" id="shared">${json.replaceAll("<", "\\u003c")}</script>
<script nonce="${nonce}">
const json = document.getElementById("shared").textContent;
(async () => {
  try {
    const cache = await caches.open("${SHARED_CACHE}");
    await cache.put("/shared/" + crypto.randomUUID(), new Response(json));
    location.replace("/write");
  } catch {
    document.getElementById("text").value = Object.values(JSON.parse(json)).filter(Boolean).join("\\n");
    document.getElementById("failed").hidden = false;
  }
})();
</script>
</body>
</html>
`;

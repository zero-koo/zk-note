/** What another app shared, until 적기 has it (ADR-0056). The way here from the service worker is in e2e/writing.spec.ts. */
import { describe, expect, it } from "vitest";
import { POST } from "../../../api/share.ts";
import { addedOnce, addedTo, textOf } from "../shared.ts";

describe("the text of what was shared", () => {
  const url = "https://example.com/a";
  it.each([
    ["a link with the name of its page", { title: "기사", text: url, url: "" }, `기사\n${url}`],
    ["a link given as one", { title: "기사", text: "", url }, `기사\n${url}`],
    ["a name and a link the text has already", { title: "기사", text: `기사 ${url}`, url }, `기사 ${url}`],
    ["the same thing three times", { title: url, text: url, url }, url],
    ["a link to a page and one to its site", { title: "", text: `${url}/b`, url }, `${url}/b\n${url}`],
    ["a name that is only part of a word", { title: "기사", text: "기사님께", url: "" }, "기사\n기사님께"],
    ["lines as a form sends them", { title: "", text: "우유\r\n빵", url: "" }, "우유\n빵"],
    ["nothing", { title: " ", text: "", url: "" }, ""],
  ])("is %s", (_, shared, text) => {
    expect(textOf(shared)).toBe(text);
  });

  it("goes after what is written already", () => {
    expect(addedTo("쓰던 글\n", "우유")).toBe("쓰던 글\n\n우유");
    expect(addedTo("", "우유")).toBe("우유");
    expect(addedTo("쓰던 글", "")).toBe("쓰던 글");
  });

  it("goes in once when the app ended before it was let go of", () => {
    expect(addedOnce("우유", "우유")).toBe("우유");
    expect(addedOnce("쓰던 글\n\n우유\n", "우유")).toBe("쓰던 글\n\n우유\n");
    expect(addedOnce("바나나우유", "우유")).toBe("바나나우유\n\n우유");
  });
});

describe("the page for a device without the service worker", () => {
  const share = async (fields: Record<string, string>) =>
    await POST(new Request("https://zk-note.test/api/share", { method: "POST", body: new URLSearchParams(fields) }));

  it("has the text as data, which cannot end its element", async () => {
    const text = "</script><script>alert(1)</script><!--";
    const html = await (await share({ title: "기사", text })).text();
    expect(html).not.toContain("alert(1)</script>");
    const { json } = /id="shared">(?<json>.*?)<\/script>/su.exec(html)!.groups!;
    expect(JSON.parse(json)).toEqual({ title: "기사", text, url: "" });
  });

  it("runs no script but its own, and is kept nowhere", async () => {
    const { headers } = await share({ text: "우유" });
    expect(headers.get("Content-Security-Policy")).toMatch(/^default-src 'none'; script-src 'nonce-[\w-]+';/u);
    expect(headers.get("Cache-Control")).toBe("no-store");
  });

  it("answers what is no form too", async () => {
    const response = await POST(new Request("https://zk-note.test/api/share", { method: "POST", body: "?" }));
    expect(response.status).toBe(200);
  });
});

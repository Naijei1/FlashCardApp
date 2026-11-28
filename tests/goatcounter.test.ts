// @vitest-environment jsdom
/// <reference types="vitest/jsdom" />

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import GoatCounter, { isAnalyticsHost, normalizeAnalyticsPath } from "../app/goatcounter";

vi.mock("next/navigation", () => ({ usePathname: () => window.location.pathname }));
vi.mock("next/script", () => ({ default: () => null }));

describe("GoatCounter hostname gate", () => {
  it("allows the production hostname", () => {
    expect(isAnalyticsHost("flashcards.naijei.com")).toBe(true);
  });

  it.each([
    "", "localhost", "127.0.0.1", "192.168.1.10", "preview.amplifyapp.com",
    "admin.naijei.com", "naijei.com", "flashcards.naijei.com.example.com",
  ])("rejects %j", (hostname) => {
    expect(isAnalyticsHost(hostname)).toBe(false);
  });
});

describe("GoatCounter path normalization", () => {
  it.each([
    ["/", "/"],
    ["/groups/new/", "/groups/new"],
    ["/decks/user%40example.com", "/decks/:id"],
    ["/study/123456789012", "/study/:id"],
    ["/review/5e1e7023-681b-49ba-b57c-9cb48759ddcc", "/review/:id"],
    ["/write/deadbeef01234567", "/write/:id"],
    ["/pinyin/private-deck", "/pinyin/:id"],
    ["/groups/group-name", "/groups/:id"],
    ["/cram/share-code", "/cram/:id"],
    ["/unknown/private-name", "/other"],
    ["/decks/private-name/extra", "/other"],
  ])("normalizes %s to %s", (pathname, expected) => {
    expect(normalizeAnalyticsPath(pathname)).toBe(expected);
  });
});

describe("City pageview beacon", () => {
  const production = "https://flashcards.naijei.com";
  const fetchMock = vi.fn<typeof fetch>();
  let root: Root;

  beforeEach(() => {
    fetchMock.mockReset().mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    root = createRoot(document.createElement("div"));
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  });

  async function visit(url: string) {
    jsdom.reconfigure({ url });
    await act(async () => root.render(createElement(GoatCounter)));
  }

  it("sends only sanitized paths and dedupes consecutive pageviews in the same bucket", async () => {
    await visit(`${production}/decks/user%40example.com?private=value#details`);
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith("https://admin.naijei.com/api/city", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: '{"path":"/decks/:id"}',
      credentials: "omit",
      referrerPolicy: "no-referrer",
      keepalive: true,
    });

    await visit(`${production}/decks/another-private-id`);
    await visit(`${production}/unknown/private-name`);
    await visit(`${production}/decks/another-private-id`);

    expect(fetchMock.mock.calls.map(([, init]) => init?.body)).toEqual([
      '{"path":"/decks/:id"}',
      '{"path":"/other"}',
      '{"path":"/decks/:id"}',
    ]);
  });

  it.each([
    ["navigator DNT", "navigator", { doNotTrack: "1" }],
    ["window DNT", "doNotTrack", "1"],
    ["GPC", "navigator", { globalPrivacyControl: true }],
  ])("skips the beacon with %s", async (_signal, key, value) => {
    vi.stubGlobal(key, value);
    await visit(`${production}/study`);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(["https://preview.amplifyapp.com/study", "http://flashcards.naijei.com/study"])(
    "skips the beacon on %s",
    async (url) => {
      await visit(url);
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );
});

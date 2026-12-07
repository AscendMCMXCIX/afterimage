import { afterEach, describe, expect, it, vi } from "vitest";
import { getOpening, pressLink, setOpening } from "./opening";

const click = { defaultPrevented: false, button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false };

afterEach(() => vi.unstubAllGlobals());

describe("pressLink", () => {
  it("shows the target's loading screen for another page in the app shell", () => {
    vi.stubGlobal("window", { location: { pathname: "/" } });
    pressLink(click, "/playlists");
    expect(getOpening()).toMatchObject({ href: "/playlists", from: "/", settled: false });
  });

  it("drops an earlier pending one when the new press goes to this page or out of the shell", () => {
    vi.stubGlobal("window", { location: { pathname: "/" } });
    setOpening({ id: "p1", name: "Night drive" });
    pressLink(click, "/");
    expect(getOpening()?.settled).toBe(true);
    setOpening({ id: "p1", name: "Night drive" });
    pressLink(click, "/signin");
    expect(getOpening()?.settled).toBe(true);
  });

  it("ignores a click that opens a new tab", () => {
    vi.stubGlobal("window", { location: { pathname: "/" } });
    setOpening({ id: "p2", name: "Morning" });
    pressLink({ ...click, metaKey: true }, "/create");
    expect(getOpening()).toMatchObject({ id: "p2", settled: false });
  });
});

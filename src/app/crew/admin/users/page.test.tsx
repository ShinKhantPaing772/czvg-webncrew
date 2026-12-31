// @vitest-environment jsdom

import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ authFetch: vi.fn() }));

vi.mock("@/lib/utils/api", () => ({ authFetch: mocks.authFetch }));
vi.mock("@/components/crew-header", () => ({
  CrewHeader: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));

import UsersPage from "./page";

let container: HTMLDivElement;
let root: Root;
let status: number;

const applicant = () => ({
  id: 3, name: "Alice Wang", callsign: "", ifc: "AliceW", email: "alice@example.com",
  status, notes: "", joined: "2026-12-01T00:00:00.000Z", application: null,
});
const button = (text: string, area: ParentNode = document) =>
  [...area.querySelectorAll("button")].find((item) => item.textContent?.trim() === text)!;
const press = (element: HTMLElement) => act(async () => { element.click(); });

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  status = 0;
  mocks.authFetch.mockReset().mockImplementation(async (_url: string, options?: RequestInit) => {
    if (options?.method === "PUT") status = JSON.parse(String(options.body)).status;
    return { ok: true, json: async () => options?.method === "PUT" ? { success: true } : [applicant()] };
  });
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => { root.render(<UsersPage />); });
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  container.remove();
  document.body.removeAttribute("style");
  vi.restoreAllMocks();
});

/** Lets every window that closes keep fading out, as if the server answered faster. */
function fadeOutSlowly() {
  const computed = window.getComputedStyle.bind(window);
  vi.spyOn(window, "getComputedStyle").mockImplementation((element, pseudo) =>
    Object.defineProperty(computed(element, pseudo), "animationName", {
      get: () => element.getAttribute("data-state") === "closed" ? "exit" : "enter",
    }));
}

it.each([["has faded out", false], ["is still fading out", true]])(
  "keeps the page usable when a pilot leaves the open tab and the confirmation %s",
  async (_name, slow) => {
    if (slow) fadeOutSlowly();
    const pending = [...container.querySelectorAll<HTMLElement>("[role=tab]")]
      .find((tab) => tab.textContent?.includes("Pending"))!;
    await act(async () => { pending.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 })); });
    await press(button("View", container));
    await press(button("Reject Application"));
    expect(document.body.style.pointerEvents).toBe("none");
    await press(button("Reject", document.querySelector("[role=alertdialog]")!));

    expect(status).toBe(2);
    expect(container.textContent).not.toContain("Alice Wang");
    expect(document.querySelectorAll("[role=dialog], [role=alertdialog]")).toHaveLength(0);
    expect(document.body.style.pointerEvents).toBe("");
  },
);

it("keeps the rest of the page blocked while the details window is still open", async () => {
  await press(button("View", container));
  await press(button("Reject Application"));
  await press(button("Reject", document.querySelector("[role=alertdialog]")!));

  expect(status).toBe(2);
  expect(document.querySelectorAll("[role=dialog]")).toHaveLength(1);
  expect(document.body.style.pointerEvents).toBe("none");
});

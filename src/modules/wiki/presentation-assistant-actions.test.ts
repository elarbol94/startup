import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth", () => ({ requireUserOrThrow: vi.fn(async () => ({ id: "local-user" })) }));
vi.mock("./presentation-access", () => ({ requirePresentationAccess: vi.fn() }));

import { checkPresentationAssistant, generatePresentationAssistant } from "./presentation-assistant-actions";
import { requirePresentationAccess } from "./presentation-access";

const input = {
  presentationId: "deck", consent: true as const,
  request: { mode: "summary" as const, locale: "en" as const, prompt: "", sources: [{ key: "s1", text: "A verified point" }] },
};
const draft = { title: "Summary", sections: [{ title: "Point", lines: ["A verified point"], keys: [], notes: "" }] };

function availableProvider() {
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("E2E_TEST", "false");
  vi.stubEnv("OPENAI_API_KEY", "mock-only-key");
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

describe("presentation assistant authorization and consent", () => {
  it("reports provider availability without a network request and requires edit access", async () => {
    availableProvider();
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    await expect(checkPresentationAssistant("deck")).resolves.toBe(true);
    expect(requirePresentationAccess).toHaveBeenCalledWith("deck", { id: "local-user" }, "edit");
    expect(fetch).not.toHaveBeenCalled();
    vi.stubEnv("E2E_TEST", "true");
    await expect(checkPresentationAssistant("deck")).resolves.toBe(false);
    await expect(generatePresentationAssistant(input)).resolves.toEqual({ status: "unavailable" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("blocks denied access and requests without consent before sending text", async () => {
    availableProvider();
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const invalid = { ...input, consent: false } as unknown as typeof input;
    await expect(generatePresentationAssistant(invalid)).rejects.toThrow();
    vi.mocked(requirePresentationAccess).mockImplementationOnce(() => { throw new Error("denied"); });
    await expect(generatePresentationAssistant(input)).rejects.toThrow("denied");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("sends only the approved content with storage disabled and validates the reply", async () => {
    availableProvider();
    const fetch = vi.fn<(url: string, args: RequestInit) => Promise<Response>>(async () => new Response(JSON.stringify({ output: [
      { type: "message", content: [{ type: "output_text", text: JSON.stringify(draft) }] },
    ] })));
    vi.stubGlobal("fetch", fetch);
    await expect(generatePresentationAssistant(input)).resolves.toEqual({ status: "ok", draft });
    expect(fetch).toHaveBeenCalledTimes(1);
    const [, options] = fetch.mock.calls[0];
    const body = JSON.parse(String(options.body));
    expect(body.store).toBe(false);
    expect(JSON.parse(body.input)).toEqual({ description: "", sources: input.request.sources });
    expect(String(options.body)).not.toContain("local-user");
    expect(String(options.body)).not.toContain("mock-only-key");
  });
});

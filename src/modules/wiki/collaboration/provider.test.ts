import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { CollaborationProvider } from "./provider";
import { decode, encode } from "./codec";

const storage = new Map<string, string>();
const providers: CollaborationProvider[] = [];
let server: Y.Doc;
let account = "alice";
let loseResponse = false;
let denied = false;
let rejectionStatus = 0;
let hold: (() => void) | undefined;
const provider = (kind: "page" | "presentation" = "page") => { const result = new CollaborationProvider(kind, "shared"); providers.push(result); return result; };
beforeEach(() => {
  account = "alice"; storage.clear(); server = new Y.Doc(); server.getText("text").insert(0, "Hello"); loseResponse = false; denied = false; rejectionStatus = 0; hold = undefined;
  vi.stubGlobal("localStorage", { get length() { return storage.size; }, key: (index: number) => [...storage.keys()][index] ?? null, getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value), removeItem: (key: string) => storage.delete(key) });
  vi.stubGlobal("EventSource", class { addEventListener() {} close() {} });
  vi.stubGlobal("fetch", vi.fn(async (_url: string, options?: RequestInit) => {
    if (denied) return Response.json({}, { status: 403 });
    if (options?.method === "POST") {
      const body = JSON.parse(String(options.body));
      if (body.update && rejectionStatus) return Response.json({}, { status: rejectionStatus });
      if (body.update) Y.applyUpdate(server, decode(body.update));
      if (hold) await new Promise<void>(resolve => { hold = resolve; });
      if (loseResponse) { loseResponse = false; throw new Error("lost response"); }
    }
    return Response.json({ update: encode(Y.encodeStateAsUpdate(server)), sequence: 1, user: { id: account, name: account } });
  }));
});
afterEach(() => { providers.splice(0).forEach(provider => provider.stop()); server.destroy(); vi.unstubAllGlobals(); });
it("keeps edits made during a save pending until both are acknowledged", async () => {
  const client = provider(); await client.start();
  hold = () => {};
  client.doc.getText("text").insert(5, " first");
  client.doc.getText("text").insert(11, " second");
  expect(client.status).toBe("saving"); expect(storage.size).toBe(1);
  const release = hold!; hold = undefined; release();
  expect(await client.flush()).toBe(true);
  expect(server.getText("text").toString()).toBe("Hello first second"); expect(storage.size).toBe(0);
});
it("recovers a lost acknowledgement after closing and reopening without duplicating text", async () => {
  const client = provider(); await client.start(); loseResponse = true;
  client.doc.getText("text").insert(5, " retained");
  expect(await client.flush()).toBe(false); expect(storage.size).toBe(1); client.stop();
  const reopened = provider(); await reopened.start();
  expect(reopened.doc.getText("text").toString()).toBe("Hello retained");
  expect(server.getText("text").toString()).toBe("Hello retained"); expect(storage.size).toBe(0);
});
it("does not let another tab's acknowledgement erase an offline journal", async () => {
  const first = provider(), second = provider(); await first.start(); await second.start();
  loseResponse = true; first.doc.getText("text").insert(5, " offline"); await first.flush();
  const key = [...storage.keys()][0];
  expect(await second.flush()).toBe(true); expect(storage.has(key)).toBe(true);
});
it("retains local changes when access is removed and refuses further writes", async () => {
  const client = provider(); await client.start(); denied = true;
  client.doc.getText("text").insert(5, " pending");
  expect(await client.flush()).toBe(false); expect(client.status).toBe("denied"); expect(storage.size).toBe(1);
  expect(server.getText("text").toString()).toBe("Hello");
});

it("does not clear an access denial when an earlier acknowledgement arrives", async () => {
  const client = provider(); await client.start(); hold = () => {};
  client.doc.getText("text").insert(5, " accepted earlier");
  client.status = "denied";
  const release = hold!; hold = undefined; release();
  await client.flush();
  expect(client.status).toBe("denied");
  client.doc.getText("text").insert(0, "blocked ");
  expect(await client.flush()).toBe(false);
  expect(server.getText("text").toString()).not.toContain("blocked");
});

it("does not recover another account's pending content", async () => {
  const alice = provider(); await alice.start(); denied = true;
  alice.doc.getText("text").insert(5, " private pending"); await alice.flush(); alice.stop();
  account = "bob"; denied = false;
  const bob = provider(); await bob.start();
  expect(bob.doc.getText("text").toString()).toBe("Hello");
  expect(storage.size).toBe(1);
});
it("journals the first edit at once and a burst of edits at most every 250 ms", async () => {
  const client = provider(); await client.start(); hold = () => {};
  const writes = vi.spyOn(localStorage, "setItem");
  for (let index = 0; index < 20; index++) client.doc.getText("text").insert(0, "x");
  expect(writes).toHaveBeenCalledTimes(1);
  await new Promise(resolve => setTimeout(resolve, 300));
  expect(writes).toHaveBeenCalledTimes(2);
  const journaled = new Y.Doc(); Y.applyUpdate(journaled, decode([...storage.values()][0]));
  expect(journaled.getText("text").toString()).toBe(`${"x".repeat(20)}Hello`);
  const release = hold!; hold = undefined; release();
});
it("reports pending changes until the server acknowledges them", async () => {
  const client = provider(); await client.start();
  expect(client.hasPendingChanges).toBe(false);
  hold = () => {};
  client.doc.getText("text").insert(5, " queued");
  expect(client.hasPendingChanges).toBe(true);
  const release = hold!; hold = undefined; release();
  expect(await client.flush()).toBe(true);
  expect(client.hasPendingChanges).toBe(false); expect(client.status).toBe("saved");
});
it("keeps changes pending while a save fails and notifies listeners", async () => {
  const client = provider(); await client.start();
  const listener = vi.fn(); client.subscribe(listener);
  loseResponse = true;
  client.doc.getText("text").insert(5, " offline");
  expect(await client.flush()).toBe(false);
  expect(client.status).toBe("reconnecting"); expect(client.hasPendingChanges).toBe(true);
  expect(listener).toHaveBeenCalled();
  expect(await client.flush()).toBe(true); expect(client.hasPendingChanges).toBe(false);
});
it("hides this tab's previous load from presence but still shows other clients", async () => {
  const session = new Map<string, string>();
  vi.stubGlobal("sessionStorage", { getItem: (key: string) => session.get(key) ?? null, setItem: (key: string, value: string) => session.set(key, value) });
  const listeners = new Map<string, (event: MessageEvent) => void>();
  vi.stubGlobal("EventSource", class { addEventListener(type: string, listener: (event: MessageEvent) => void) { listeners.set(type, listener); } close() {} });
  const first = provider(); await first.start(); first.stop();
  const reloaded = provider(); await reloaded.start();
  expect(reloaded.client).not.toBe(first.client);
  const presence = [{ client: first.client, name: "alice", userId: "alice" }, { client: "other-tab", name: "alice", userId: "alice" }, { client: reloaded.client, name: "alice", userId: "alice" }];
  listeners.get("presence")!({ data: JSON.stringify(presence) } as MessageEvent);
  expect(reloaded.people.map(person => person.client)).toEqual(["other-tab"]);
  // A live client is never retired, so a duplicated tab cannot hide it.
  expect(JSON.parse(session.values().next().value!)).toEqual([first.client]);
});
it("does not notify listeners for a heartbeat that changes nothing", async () => {
  const client = provider(); await client.start();
  expect(client.status).toBe("saved");
  const listener = vi.fn(); client.subscribe(listener);
  expect(await client.flush()).toBe(true);
  expect(listener).not.toHaveBeenCalled();
  client.doc.getText("text").insert(5, "!");
  expect(await client.flush()).toBe(true);
  expect(listener).toHaveBeenCalled(); expect(client.status).toBe("saved");
});

it.each([400, 413])("keeps a rejected %i draft downloadable without replaying it on reopen", async (status) => {
  const first = provider("presentation"); await first.start();
  rejectionStatus = status;
  first.doc.getText("text").insert(5, " rejected");
  expect(await first.flush()).toBe(false);
  expect(first.hasRejectedChanges).toBe(true);
  first.stop();

  const reopened = provider("presentation"); await reopened.start();
  expect(reopened.hasPendingChanges).toBe(false);
  expect(reopened.status).toBe("saved");
  expect(reopened.doc.getText("text").toString()).toBe("Hello");
  const [[key, value]] = reopened.rejectedDrafts;
  const draft = new Y.Doc();
  Y.applyUpdate(draft, decode(value));
  expect(draft.getText("text").toString()).toBe("Hello rejected");
  draft.destroy();

  rejectionStatus = 0;
  reopened.doc.getText("text").insert(5, " accepted");
  expect(await reopened.flush()).toBe(true);
  expect(server.getText("text").toString()).toBe("Hello accepted");
  expect(storage.size).toBe(1);
  reopened.discardRejectedDraft(key);
  expect(storage.size).toBe(0);
});

it("quarantines a legacy journal rejected on replay and keeps it available after a second reopen", async () => {
  const legacy = new Y.Doc();
  Y.applyUpdate(legacy, Y.encodeStateAsUpdate(server));
  legacy.getText("text").insert(5, " legacy");
  storage.set("wiki-collaboration:alice:/api/wiki/collaboration/presentation/shared:old", encode(Y.encodeStateAsUpdate(legacy)));
  legacy.destroy();

  rejectionStatus = 400;
  const first = provider("presentation"); await first.start();
  expect(first.hasRejectedChanges).toBe(true);
  first.stop();
  const reopened = provider("presentation"); await reopened.start();
  expect(reopened.status).toBe("saved");
  expect(reopened.doc.getText("text").toString()).toBe("Hello");
  expect(reopened.rejectedDrafts.size).toBe(1);
  expect(storage.size).toBe(1);
});

it("keeps a recovery storage failure visible until the pending changes are acknowledged", async () => {
  const client = provider("presentation"); await client.start();
  const write = vi.spyOn(localStorage, "setItem").mockImplementation(() => { throw new Error("Quota exceeded"); });
  hold = () => {};
  client.doc.getText("text").insert(5, " pending");
  expect(client.hasPendingChanges).toBe(true);
  expect(client.recoveryAvailable).toBe(false);
  write.mockRestore();
  const release = hold!; hold = undefined; release();
  expect(await client.flush()).toBe(true);
  expect(client.hasPendingChanges).toBe(false);
  expect(client.recoveryAvailable).toBe(true);
});

it("skips a previously journaled edit after local storage refuses to mark it rejected", async () => {
  const session = new Map<string, string>();
  vi.stubGlobal("sessionStorage", { getItem: (key: string) => session.get(key) ?? null, setItem: (key: string, value: string) => session.set(key, value) });
  const first = provider("presentation"); await first.start();
  rejectionStatus = 400;
  first.doc.getText("text").insert(5, " rejected");
  vi.spyOn(localStorage, "setItem").mockImplementation(() => { throw new Error("Quota exceeded"); });
  expect(await first.flush()).toBe(false);
  expect(first.recoveryAvailable).toBe(false);
  first.stop();

  const reopened = provider("presentation"); await reopened.start();
  expect(reopened.hasPendingChanges).toBe(false);
  expect(reopened.doc.getText("text").toString()).toBe("Hello");
  expect(reopened.rejectedDrafts.size).toBe(1);
});

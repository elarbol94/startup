"use client";
import { clientUUID } from "@/lib/client-uuid";
import * as Y from "yjs";
import { decode, encode, REMOTE, type Kind } from "./codec";
import { readRetiredClients, retiredClientsKey, setClientRetired } from "./retired-clients";

export type Presence = { client: string; name: string; userId: string; cursor?: { anchor: string; head: string } | null; selectedIds?: string[] };
export type CollaborationStatus = "connecting" | "saving" | "saved" | "reconnecting" | "denied" | "error";

/** What editors need from a collaboration transport (HTTP or WebSocket). */
export interface CollaborationClient {
  readonly doc: Y.Doc;
  readonly client: string;
  status: CollaborationStatus;
  ready: boolean;
  recoveryAvailable: boolean;
  people: Presence[];
  user: { id: string; name: string };
  /** Why the last save failed, when the transport can tell (e.g. "tooLarge"). */
  errorReason?: string | null;
  /** Rejected drafts are available for download without replaying them on open. */
  readonly rejectedDrafts: ReadonlyMap<string, string>;
  readonly hasRejectedChanges: boolean;
  discardRejectedDraft(key: string): void;
  /** When the server last confirmed a successful store, if the transport knows. */
  savedAt?: number | null;
  /** True while this tab holds edits the server has not acknowledged yet (queued or in flight). */
  readonly hasPendingChanges: boolean;
  subscribe(listener: () => void): () => void;
  setPresence(presence: Pick<Presence, "cursor" | "selectedIds">): void;
  start(): Promise<void>;
  /** Resolves true once everything shown locally is durably stored. */
  flush(): Promise<boolean>;
  stop(): void;
}

// Prefixed values distinguish drafts held for recovery from legacy raw Yjs journals.
const pendingPrefix = ":";
const rejectedPrefix = "!";
const rejectedSessionKey = (key: string) => `rejected:${key}`;

function markedRejected(key: string, value: string) {
  if (value.startsWith(rejectedPrefix)) return true;
  try { return sessionStorage.getItem(rejectedSessionKey(key)) === value; }
  catch { return false; }
}

function rawJournal(value: string) {
  return value.startsWith(pendingPrefix) || value.startsWith(rejectedPrefix) ? value.slice(1) : value;
}

export class CollaborationProvider implements CollaborationClient {
  readonly doc = new Y.Doc();
  readonly client = clientUUID();
  status: CollaborationStatus = "connecting";
  ready = false;
  recoveryAvailable = true;
  errorReason: string | null = null;
  hasRejectedChanges = false;
  private readonly rejected = new Map<string, string>();
  get rejectedDrafts(): ReadonlyMap<string, string> { return this.rejected; }
  people: Presence[] = [];
  user = { id: "", name: "" };
  private listeners = new Set<() => void>();
  private pending: Uint8Array[] = [];
  private key = "";
  private recovered = new Map<string, string>();
  private source?: EventSource;
  private retry?: ReturnType<typeof setInterval>;
  private presenceTimer?: ReturnType<typeof setTimeout>;
  private journalTimer?: ReturnType<typeof setTimeout>;
  private journalDirty = false;
  private inFlight?: Promise<boolean>;
  private disposed = true;
  private generation = 0;
  private presence: Pick<Presence, "cursor" | "selectedIds"> = {};
  private sequence = 0;
  /** This tab's earlier loads, whose presence lingers briefly on the server. */
  private retired: Set<string>;
  private readonly retiredKey: string;
  readonly url: string;
  constructor(private readonly kind: Kind, id: string) {
    this.url = `/api/wiki/collaboration/${kind}/${encodeURIComponent(id)}`;
    this.retiredKey = retiredClientsKey(this.url);
    this.retired = new Set(readRetiredClients(this.retiredKey));
    this.doc.on("update", (update: Uint8Array, origin: unknown) => {
      if (origin === REMOTE) return;
      this.pending.push(update);
      if (this.hasRejectedChanges) { this.quarantine(); this.emit(); return; }
      this.journalSoon();
      // Refused transports keep the edit journaled; listeners still learn it is pending.
      if (this.status === "denied" || this.status === "error") { this.emit(); return; }
      this.setStatus("saving");
      if (this.ready && !this.disposed) void this.flush();
    });
  }
  get hasPendingChanges() { return this.pending.length > 0; }
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private emit() { this.listeners.forEach(listener => listener()); }
  private setStatus(status: CollaborationStatus) {
    if ((this.status === "denied" || this.status === "error") && status !== this.status) return;
    // The 3 s presence heartbeat reports "saved" again and again; re-rendering every
    // subscribed editor for it is wasted work.
    if (status === this.status) return;
    this.status = status; this.emit();
  }
  /**
   * Encoding the whole document on every update stalls drags on large documents, so the first
   * edit is journaled at once and further ones at most every 250 ms (and on pagehide/stop).
   * shortcut: a browser crash can lose the last 250 ms from the journal; those edits were already sent.
   */
  private journalSoon() {
    this.journalDirty = true;
    if (this.journalTimer) return;
    this.journal();
    this.journalTimer = setTimeout(() => { this.journalTimer = undefined; if (this.journalDirty) this.journalSoon(); }, 250);
  }
  private journal() {
    this.journalDirty = false;
    if (!this.key || !this.ready || this.hasRejectedChanges) return;
    try {
      if (this.pending.length) localStorage.setItem(this.key, (this.kind === "presentation" ? pendingPrefix : "") + encode(Y.encodeStateAsUpdate(this.doc)));
      else {
        localStorage.removeItem(this.key);
        for (const [key, value] of this.recovered) if (localStorage.getItem(key) === value) localStorage.removeItem(key);
        this.recovered.clear();
        this.setRecoveryAvailable(true);
      }
    } catch { this.setRecoveryAvailable(false); }
  }
  private setRecoveryAvailable(available: boolean) {
    if (this.recoveryAvailable === available) return;
    this.recoveryAvailable = available;
    this.emit();
  }
  private quarantine() {
    const snapshot = encode(Y.encodeStateAsUpdate(this.doc));
    this.rejected.set(this.key, snapshot);
    try {
      // Replacing the journal in place also prevents old drafts from replaying if the
      // rejection happened while reopening a page with several pending journals.
      localStorage.setItem(this.key, rejectedPrefix + snapshot);
      for (const [key, value] of this.recovered) if (key !== this.key && localStorage.getItem(key) === value) localStorage.removeItem(key);
      this.recovered.clear();
      this.setRecoveryAvailable(true);
    } catch {
      // If the final snapshot is larger than the journal quota, flag the previous
      // locally saved bytes and keep the full draft available in this tab.
      for (const [key, value] of [[this.key, null] as const, ...this.recovered]) {
        try {
          const stored = localStorage.getItem(key);
          if (!stored || (value !== null && stored !== value) || markedRejected(key, stored)) continue;
          try { localStorage.setItem(key, rejectedPrefix + rawJournal(stored)); }
          // Session storage can remember what must not replay even when the
          // browser refuses writes to local storage.
          catch { sessionStorage.setItem(rejectedSessionKey(key), stored); }
        } catch { /* The full draft is still downloadable in this tab. */ }
      }
      this.setRecoveryAvailable(false);
    }
  }
  discardRejectedDraft(key: string) {
    if (!this.rejected.has(key) || this.hasRejectedChanges) return;
    try {
      const stored = localStorage.getItem(key);
      if (stored && markedRejected(key, stored) && rawJournal(stored) === this.rejected.get(key)) localStorage.removeItem(key);
    }
    catch { return; }
    this.rejected.delete(key);
    this.emit();
  }
  setPresence(presence: Pick<Presence, "cursor" | "selectedIds">) {
    if (JSON.stringify(presence) === JSON.stringify(this.presence)) return;
    this.presence = presence;
    if (!this.presenceTimer) this.presenceTimer = setTimeout(() => {
      this.presenceTimer = undefined;
      if (this.ready && !this.disposed) void this.flush();
    }, 250);
  }
  private retire = () => { setClientRetired(this.retiredKey, this.client, true); if (this.journalDirty) this.journal(); };
  private revive = () => setClientRetired(this.retiredKey, this.client, false);
  async start() {
    this.disposed = false;
    this.revive();
    if (typeof window !== "undefined") { window.addEventListener("pagehide", this.retire); window.addEventListener("pageshow", this.revive); }
    const generation = ++this.generation;
    const connect = async () => {
      try {
        const response = await fetch(this.url, { cache: "no-store", signal: AbortSignal.timeout(15_000) });
        if (this.disposed || generation !== this.generation) return;
        if (!response.ok) { this.setStatus(response.status === 401 || response.status === 403 ? "denied" : "reconnecting"); return; }
        const data = await response.json();
        if (this.disposed || generation !== this.generation) return;
        this.user = data.user;
        const prefix = `wiki-collaboration:${this.user.id}:${this.url}:`;
        this.key = `${prefix}${this.client}`;
        Y.applyUpdate(this.doc, decode(data.update), REMOTE);
        if (!this.ready) {
          const serverVector = Y.encodeStateVector(this.doc);
          try {
            for (let index = 0; index < localStorage.length; index++) {
              const key = localStorage.key(index);
              if (!key?.startsWith(prefix)) continue;
              const recovered = localStorage.getItem(key);
              if (!recovered) continue;
              if (this.kind === "presentation" && markedRejected(key, recovered)) {
                this.rejected.set(key, rawJournal(recovered));
                continue;
              }
              const update = decode(rawJournal(recovered));
              Y.applyUpdate(this.doc, update, REMOTE);
              this.recovered.set(key, recovered);
            }
          } catch { this.recoveryAvailable = false; }
          if (this.recovered.size) this.pending.push(Y.encodeStateAsUpdate(this.doc, serverVector));
        }
        this.sequence = data.sequence;
        this.ready = true;
        this.setStatus(this.pending.length ? "saving" : "saved");
        this.source?.close();
        this.source = new EventSource(`${this.url}?stream=1&after=${this.sequence}`);
        this.source.addEventListener("update", event => {
          try { const data = JSON.parse((event as MessageEvent).data); Y.applyUpdate(this.doc, decode(data.update), REMOTE); this.sequence = data.sequence; this.journal(); }
          catch { this.setStatus("error"); }
        });
        this.source.addEventListener("presence", event => { this.people = JSON.parse((event as MessageEvent).data).filter((person: Presence) => person.client !== this.client && !this.retired.has(person.client)); this.emit(); });
        this.source.addEventListener("denied", () => { this.source?.close(); this.setStatus("denied"); });
        this.source.onerror = () => { if (this.status !== "denied" && this.status !== "error") this.setStatus("reconnecting"); };
        this.source.onopen = () => { if (this.status !== "denied" && this.status !== "error") this.setStatus(this.pending.length ? "saving" : "saved"); };
        await this.flush();
      } catch { if (!this.disposed) this.setStatus("reconnecting"); }
    };
    await connect();
    if (!this.disposed && generation === this.generation) this.retry = setInterval(() => {
      if (this.status === "denied" || this.status === "error") return;
      if (!this.ready) void connect(); else void this.flush();
    }, 3000);
  }
  flush(): Promise<boolean> {
    if (this.inFlight) return this.inFlight.then(ok => ok && this.pending.length ? this.flush() : ok);
    if (!this.ready || this.status === "denied" || this.status === "error") return Promise.resolve(false);
    const count = this.pending.length;
    const update = count ? encode(Y.mergeUpdates(this.pending.slice(0, count))) : undefined;
    this.inFlight = (async () => {
      try {
        if (count) this.setStatus("saving");
        const response = await fetch(this.url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ client: this.client, update, presence: this.presence }), signal: AbortSignal.timeout(15_000) });
        if (!response.ok) {
          if (this.kind === "presentation" && count && (response.status === 400 || response.status === 413) && this.status !== "denied") {
            this.hasRejectedChanges = true;
            this.errorReason = response.status === 413 ? "tooLarge" : "invalid";
            this.quarantine();
          }
          this.setStatus(response.status === 401 || response.status === 403 ? "denied" : response.status === 400 || response.status === 413 ? "error" : "reconnecting");
          return false;
        }
        const data = await response.json();
        Y.applyUpdate(this.doc, decode(data.update), REMOTE);
        this.pending.splice(0, count);
        this.journal();
        this.setStatus(this.pending.length ? "saving" : "saved");
        return true;
      } catch { this.setStatus("reconnecting"); return false; }
      finally { this.inFlight = undefined; }
    })();
    return this.inFlight.then(ok => ok && this.pending.length ? this.flush() : ok);
  }
  stop() {
    this.retire();
    if (typeof window !== "undefined") { window.removeEventListener("pagehide", this.retire); window.removeEventListener("pageshow", this.revive); }
    this.disposed = true; this.generation++; this.source?.close(); clearInterval(this.retry); clearTimeout(this.presenceTimer); this.presenceTimer = undefined; clearTimeout(this.journalTimer); this.journalTimer = undefined; this.journal(); }
}

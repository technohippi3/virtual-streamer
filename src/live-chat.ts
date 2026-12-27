import { randomUUID } from "node:crypto";
import { suitableForAir } from "./director.ts";

export type Entry = {
  token: string;
  text: string;
  received: number;
  viewerKey: string;
};
type Message = { id: string; authorId: string; isHost: boolean; text: string };
type Update = { cursor: string; reset: boolean; messages: Message[] };
type Event =
  | { kind: "request"; title: string }
  | { kind: "message"; item: Entry }
  | { kind: "clear" };

export function liveEndpoint(value: string) {
  const u = new URL(value);
  if (
    (u.protocol !== "https:" &&
      !(
        u.protocol === "http:" &&
        ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname)
      )) ||
    u.username ||
    u.password ||
    u.hash ||
    u.search ||
    !/^\/api\/public\/live\/0x[a-f0-9]{64}$/.test(u.pathname)
  )
    throw Error(
      "Set LIVE_CHAT_URL to the public HTTPS live metadata URL for one post.",
    );
  return u;
}

function valid(u: Update) {
  return (
    u &&
    typeof u.cursor === "string" &&
    /^[a-z0-9.-]{1,80}$/.test(u.cursor) &&
    typeof u.reset === "boolean" &&
    Array.isArray(u.messages) &&
    u.messages.length <= 50 &&
    u.messages.every(
      (m) =>
        m &&
        typeof m.id === "string" &&
        m.id.length > 0 &&
        m.id.length < 256 &&
        typeof m.authorId === "string" &&
        m.authorId.length > 0 &&
        m.authorId.length < 256 &&
        typeof m.text === "string" &&
        m.text.length <= 200 &&
        typeof m.isHost === "boolean",
    )
  );
}

// The feed has no creation timestamp. Establish a baseline on connect or
// recovery, and never interpret a replacement snapshot as fresh audience chat.
export class LiveInbox {
  private endpoint: URL;
  private emit: (e: Event) => void;
  private controller?: AbortController;
  private timer?: NodeJS.Timeout;
  private cursor = "start";
  private baseline = true;
  private seen = new Set<string>();
  private items: Entry[] = [];
  private status = "Disconnected";
  private session = randomUUID();

  constructor(url: string, emit: (event: Event) => void) {
    this.endpoint = liveEndpoint(url);
    this.emit = emit;
  }
  snapshot() {
    this.items = this.items.filter((i) => Date.now() - i.received < 45000);
    return {
      connected: !!this.controller,
      status: this.status,
      items: this.items.map(({ token, text, received }) => ({
        token,
        text,
        received,
      })),
    };
  }
  peek(token: string) {
    this.snapshot();
    return this.items.find((i) => i.token === token);
  }
  consume(token: string) {
    this.snapshot();
    const i = this.items.findIndex((m) => m.token === token);
    if (i >= 0) return this.items.splice(i, 1)[0];
  }
  beginShow() {
    if (!this.controller) return;
    this.disconnect();
    this.connect();
  }
  private clear() {
    this.items = [];
    this.session = randomUUID();
    this.emit({ kind: "clear" });
  }
  disconnect(status = "Disconnected") {
    clearTimeout(this.timer);
    this.controller?.abort();
    this.controller = undefined;
    this.status = status;
    this.cursor = "start";
    this.baseline = true;
    this.seen.clear();
    this.clear();
  }
  connect() {
    if (this.controller) return;
    this.status = "Connecting";
    this.controller = new AbortController();
    void this.poll(this.controller.signal);
  }
  private async poll(signal: AbortSignal) {
    try {
      const response = await fetch(this.endpoint, {
        redirect: "error",
        headers: { "x-live-chat": this.cursor },
        signal: AbortSignal.any([signal, AbortSignal.timeout(6000)]),
        cache: "no-store",
      });
      if (!response.ok) throw Error();
      const body = (await response.json()) as {
        broadcast?: { postId: string; state: string };
        chat: Update;
      };
      if (signal.aborted) return;
      if (
        !body.broadcast ||
        body.broadcast.postId !== this.endpoint.pathname.split("/").at(-1)
      )
        return this.disconnect("Wrong broadcast");
      if (body.broadcast.state === "ended")
        return this.disconnect("Broadcast ended");
      if (body.broadcast.state !== "live" || !valid(body.chat)) throw Error();
      this.accept(body.chat);
      this.status = "Listening";
    } catch {
      if (signal.aborted) return;
      if (!this.baseline) this.clear();
      this.status = "Chat unavailable · reconnecting";
      this.cursor = "start";
      this.baseline = true;
    }
    if (!signal.aborted)
      this.timer = setTimeout(() => void this.poll(signal), 2000);
  }
  private accept(update: Update) {
    const replaced = update.reset && this.cursor !== "start";
    if (replaced) this.clear();
    const skip = this.baseline || replaced;
    this.baseline = false;
    this.cursor = update.cursor;
    let latest: Entry | undefined;
    for (const row of update.messages) {
      if (this.seen.has(row.id)) continue;
      this.seen.add(row.id);
      if (this.seen.size > 256)
        this.seen.delete(this.seen.values().next().value!);
      const text = row.text.trim();
      if (skip || row.isHost || !suitableForAir(text)) continue;
      if (/^!request\b/i.test(text)) {
        this.emit({
          kind: "request",
          title: text.replace(/^!request\b/i, "").trim(),
        });
        continue;
      }
      latest = {
        token: randomUUID(),
        text,
        received: Date.now(),
        viewerKey: this.session + "/" + row.authorId,
      };
      this.items.unshift(latest);
      this.items.length = Math.min(this.items.length, 12);
    }
    // At most one automatic consideration per poll, regardless of a burst.
    if (latest) this.emit({ kind: "message", item: latest });
  }
}

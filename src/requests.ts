import { opendir } from "node:fs/promises";
import { join, extname, basename } from "node:path";
import { acceptable } from "./director.ts";

// A local index of search tokens, not a playable queue. Never load a chat-supplied path.
export function titleKey(text: string) {
  return (
    text
      .normalize("NFKC")
      .toLowerCase()
      .match(/[\p{L}\p{N}]+/gu) ?? []
  ).join(" ");
}
function words(text: string) {
  return [...new Set(titleKey(text).split(" ").filter(Boolean))];
}
type Suggestion = { title: string; status: string };
export class Requests {
  private index = new Map<string, Set<number>>();
  private count = 0;
  private items = new Map<string, Suggestion>();
  private scanning = false;
  private incomplete = false;
  private approved: Set<string>;

  private pool: Set<string>;
  constructor(queued: string[], pool: string[] = []) {
    this.pool = new Set(pool.map(titleKey));
    this.approved = new Set(queued.map(titleKey));
  }
  updateQueue(titles: string[]) {
    this.approved = new Set(titles.map(titleKey));
    for (const item of this.items.values())
      item.status = this.status(item.title);
  }
  async scan(root: string) {
    this.scanning = true;
    const visit = async (folder: string) => {
      try {
        for await (const item of await opendir(folder)) {
          if (item.name.startsWith(".") || item.isSymbolicLink()) continue;
          if (item.isDirectory()) {
            await visit(join(folder, item.name));
            continue;
          }
          if (
            !item.isFile() ||
            !/\.(mp3|wav|flac|aiff?|opus|ogg|m4a)$/i.test(item.name)
          )
            continue;
          const id = this.count++;
          for (const word of words(basename(item.name, extname(item.name)))) {
            const matches = this.index.get(word) ?? new Set<number>();
            matches.add(id);
            this.index.set(word, matches);
          }
        }
      } catch {
        this.incomplete = true;
      }
    };
    await visit(root);
    this.scanning = false;
    for (const item of this.items.values())
      item.status = this.status(item.title);
  }
  private status(title: string) {
    const tokens = words(title);
    if (this.approved.has(titleKey(title))) return "Already in this set";
    if (this.pool.has(titleKey(title))) return "Ready for the next set";
    if (this.scanning) return "Checking local files";
    const lists = tokens
      .map((w) => this.index.get(w) ?? new Set<number>())
      .sort((a, b) => a.size - b.size);
    for (const id of lists[0])
      if (lists.every((s) => s.has(id)))
        return "Possible local match · review needed";
    return "Pending · no match in index";
  }
  submit(input: string) {
    const title = input.trim(),
      key = titleKey(title);
    if (
      !acceptable(title) ||
      key.length < 2 ||
      title.length > 80 ||
      /[\\/:]/.test(title)
    )
      return "Use a short song title without links or paths.";
    if (this.items.has(key)) return "Already requested.";
    if (this.items.size >= 25) return "Request list is full.";
    const status = this.status(title);
    this.items.set(key, { title, status });
    return status;
  }
  clear() {
    this.items.clear();
  }
  snapshot() {
    return {
      indexed: this.count,
      scanning: this.scanning,
      incomplete: this.incomplete,
      items: [...this.items.values()],
    };
  }
}

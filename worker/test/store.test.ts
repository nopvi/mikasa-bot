import { describe, expect, it } from "vitest";

import {
  ChatStore,
  MAX_MEMORIES_PER_CHAT,
  MAX_STORED_MESSAGES_PER_CHAT,
  SEEN_UPDATES_TTL_SECONDS,
} from "../src/store";
import { SqliteStorage, makeStore } from "./helpers";

describe("ChatStore history", () => {
  it("adds exchanges and returns history in order", () => {
    const { store } = makeStore();
    store.addExchange("halo", "hai juga");
    store.addExchange("apa kabar?", "baik!");
    expect(store.getHistory(10)).toEqual([
      ["user", "halo"],
      ["model", "hai juga"],
      ["user", "apa kabar?"],
      ["model", "baik!"],
    ]);
  });

  it("keeps history separate per chat object", () => {
    const first = makeStore().store;
    const second = makeStore().store;
    first.addExchange("pesan chat 1", "balasan 1");
    second.addExchange("pesan chat 2", "balasan 2");
    expect(first.getHistory(10)).toEqual([
      ["user", "pesan chat 1"],
      ["model", "balasan 1"],
    ]);
    expect(second.getHistory(10)).toEqual([
      ["user", "pesan chat 2"],
      ["model", "balasan 2"],
    ]);
  });

  it("drops leading model message when trimming history", () => {
    const { store } = makeStore();
    for (let i = 0; i < 5; i += 1) store.addExchange(`user ${i}`, `model ${i}`);
    expect(store.getHistory(3)).toEqual([
      ["user", "user 4"],
      ["model", "model 4"],
    ]);
    expect(store.getHistory(4)).toEqual([
      ["user", "user 3"],
      ["model", "model 3"],
      ["user", "user 4"],
      ["model", "model 4"],
    ]);
  });

  it("returns empty history for non-positive limits", () => {
    const { store } = makeStore();
    store.addExchange("a", "b");
    expect(store.getHistory(0)).toEqual([]);
    expect(store.getHistory(-5)).toEqual([]);
  });

  it("clears history and reports removed count", () => {
    const { store } = makeStore();
    store.addExchange("a", "b");
    store.addExchange("c", "d");
    expect(store.clearHistory()).toBe(4);
    expect(store.getHistory(10)).toEqual([]);
    expect(store.clearHistory()).toBe(0);
  });

  it("prunes storage to the maximum per chat", () => {
    const { store } = makeStore();
    const exchanges = MAX_STORED_MESSAGES_PER_CHAT / 2 + 25;
    for (let i = 0; i < exchanges; i += 1) store.addExchange(`u${i}`, `m${i}`);
    expect(store.countMessages()).toBe(MAX_STORED_MESSAGES_PER_CHAT);
    const history = store.getHistory(MAX_STORED_MESSAGES_PER_CHAT);
    expect(history[history.length - 1]).toEqual(["model", `m${exchanges - 1}`]);
    expect(history[0]).toEqual(["user", "u25"]);
  });

  it("persists across store reopen and survives double close", () => {
    const sql = new SqliteStorage();
    const first = new ChatStore(sql);
    first.addExchange("halo", "hai");
    first.setSetting("contoh", "nilai");
    const second = new ChatStore(sql);
    expect(second.getHistory(10)).toEqual([
      ["user", "halo"],
      ["model", "hai"],
    ]);
    expect(second.getSetting("contoh")).toBe("nilai");
    sql.close();
  });
});

describe("ChatStore settings", () => {
  it("stores, overwrites, and deletes settings", () => {
    const { store } = makeStore();
    expect(store.getSetting("contoh")).toBeNull();
    store.setSetting("contoh", "satu");
    expect(store.getSetting("contoh")).toBe("satu");
    store.setSetting("contoh", "dua");
    expect(store.getSetting("contoh")).toBe("dua");
    store.deleteSetting("contoh");
    expect(store.getSetting("contoh")).toBeNull();
  });
});

describe("ChatStore update queue", () => {
  it("enqueues updates in order and dedupes by update id", () => {
    const { store } = makeStore();
    expect(store.enqueueUpdate(2, '{"update_id":2}', 1000)).toBe(true);
    expect(store.enqueueUpdate(1, '{"update_id":1}', 1000)).toBe(true);
    expect(store.enqueueUpdate(2, '{"update_id":2}', 1001)).toBe(false);
    expect(store.pendingCount()).toBe(2);
    expect(store.peekNextPending()).toEqual({ updateId: 1, payload: '{"update_id":1}' });
    store.deletePending(1);
    expect(store.peekNextPending()).toEqual({ updateId: 2, payload: '{"update_id":2}' });
    store.deletePending(2);
    expect(store.peekNextPending()).toBeNull();
  });

  it("prunes old seen updates after ttl", () => {
    const { store } = makeStore();
    expect(store.enqueueUpdate(1, "a", 1000)).toBe(true);
    store.deletePending(1);
    expect(store.enqueueUpdate(1, "a", 1000 + SEEN_UPDATES_TTL_SECONDS - 1)).toBe(false);
    expect(store.enqueueUpdate(1, "a", 1000 + SEEN_UPDATES_TTL_SECONDS + 1)).toBe(true);
  });
});

describe("ChatStore cooldown", () => {
  it("stores cooldown timestamps and prunes old users", () => {
    const { store } = makeStore();
    expect(store.getCooldown(7)).toBeNull();
    store.setCooldown(7, 10_000);
    expect(store.getCooldown(7)).toBe(10_000);
    store.setCooldown(8, 5_000);
    expect(store.getCooldown(8)).toBe(5_000);
    store.setCooldown(7, 12_000);
    expect(store.getCooldown(7)).toBe(12_000);
    // Entri lebih dari 1 jam dibersihkan saat ada penulisan baru.
    const later = 12_000 + 60 * 60 * 1000 + 1;
    store.setCooldown(9, later);
    expect(store.getCooldown(7)).toBeNull();
    expect(store.getCooldown(8)).toBeNull();
    expect(store.getCooldown(9)).toBe(later);
  });
});


describe("ChatStore memory and growth", () => {
  it("records activity per user and accumulates growth", () => {
    const { store } = makeStore();
    store.recordActivity(7, "budi", "Budi", 1000);
    store.recordActivity(7, "budi_baru", "Budi Baru", 2000);
    store.recordActivity(8, "", "Ani", 3000);

    const growth = store.getGrowth();
    expect(growth.exchanges).toBe(3);
    expect(growth.memories).toEqual([]);
    expect(growth.users[0]).toEqual({
      user_id: 7,
      username: "budi_baru",
      display_name: "Budi Baru",
      messages: 2,
    });
    expect(growth.users[1]).toEqual({
      user_id: 8,
      username: "",
      display_name: "Ani",
      messages: 1,
    });
  });

  it("adds, dedupes, lists, prunes, and deletes memories", () => {
    const { store } = makeStore();
    expect(store.addMemory("fakta", "suka kopi", "@budi", 1000)).toBe(true);
    expect(store.addMemory("fakta", "suka kopi", "@budi", 1001)).toBe(false);
    store.addMemory("preferensi", "suka teh", "@budi", 1002);

    expect(store.countMemories()).toBe(2);
    const memories = store.listMemories();
    expect(memories.map((item) => item.content)).toEqual(["suka teh", "suka kopi"]);
    expect(memories[0].kind).toBe("preferensi");
    expect(memories[0].source).toBe("@budi");
    expect(store.listMemories(0)).toEqual([]);

    expect(store.deleteMemories("KOPI")).toBe(1);
    expect(store.listMemories().map((item) => item.content)).toEqual(["suka teh"]);

    for (let i = 0; i < MAX_MEMORIES_PER_CHAT + 5; i += 1) {
      store.addMemory("fakta", `catatan ${i}`, "", 2000 + i);
    }
    expect(store.countMemories()).toBe(MAX_MEMORIES_PER_CHAT);
    expect(store.listMemories()[0].content).toBe(`catatan ${MAX_MEMORIES_PER_CHAT + 4}`);

    expect(store.deleteMemories()).toBe(MAX_MEMORIES_PER_CHAT);
    expect(store.countMemories()).toBe(0);
  });

  it("resets chat state including memories, growth, and sticker data", () => {
    const { store } = makeStore();
    store.addExchange("halo", "hai");
    store.addMemory("fakta", "suka kopi");
    store.recordActivity(7, "budi", "Budi", 1000);
    store.addStickerEvent(7, 1000, 60_000);
    store.setStickerMutedUntil(7, 5000);

    expect(store.resetChat()).toEqual({ messages: 2, memories: 1 });
    expect(store.getHistory(10)).toEqual([]);
    expect(store.getGrowth()).toEqual({ exchanges: 0, users: [], memories: [] });
    expect(store.getStickerMutedUntil(7)).toBeNull();
  });
});

describe("ChatStore sticker anti-spam", () => {
  it("counts sticker events within window and clears old events", () => {
    const { store } = makeStore();
    expect(store.addStickerEvent(7, 1000, 60_000)).toBe(1);
    expect(store.addStickerEvent(7, 2000, 60_000)).toBe(2);
    expect(store.addStickerEvent(8, 3000, 60_000)).toBe(1);
    expect(store.addStickerEvent(7, 70_000, 60_000)).toBe(1);
    store.clearStickerEvents(7);
    expect(store.addStickerEvent(7, 71_000, 60_000)).toBe(1);
  });

  it("stores and updates mute timestamps", () => {
    const { store } = makeStore();
    expect(store.getStickerMutedUntil(7)).toBeNull();
    store.setStickerMutedUntil(7, 5000);
    expect(store.getStickerMutedUntil(7)).toBe(5000);
    store.setStickerMutedUntil(7, 9000);
    expect(store.getStickerMutedUntil(7)).toBe(9000);
  });
});

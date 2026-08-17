/**
 * IndexedDB implementation of VibesStorage (plan.md §2.5, step 1).
 *
 * Database "vibes", version 1, with one object store per concern. All access
 * goes through small promisified helpers around IDBRequest/IDBTransaction —
 * no external deps.
 */

import type {
  ClaimSet,
  Conversation,
  LedgerEntry,
  Settings,
} from "../lib/types";
import type { FileIndexEntry, Tombstone, VibesStorage } from "./types";

const DB_NAME = "vibes";
const DB_VERSION = 1;

const STORE_CONVERSATIONS = "conversations";
const STORE_CLAIMSETS = "claimsets";
const STORE_FILEINDEX = "fileindex";
const STORE_TOMBSTONES = "tombstones";
const STORE_SETTINGS = "settings";
const STORE_LEDGER = "ledger";
const STORE_BLOBS = "blobs";

const SETTINGS_KEY = "settings";

/** A ledger row as actually stored (autoIncrement key + conversationId for
 * the index), distinct from the LedgerEntry the public interface deals in. */
interface StoredLedgerEntry extends LedgerEntry {
  id?: number;
  conversationId: string;
}

/** ClaimSet as stored, carrying the conversationId the interface requires
 * alongside it but does not expose on ClaimSet itself. */
interface StoredClaimSet extends ClaimSet {
  conversationId: string;
}

interface StoredSettings extends Settings {
  key: typeof SETTINGS_KEY;
}

function wrapError(context: string, err: unknown): Error {
  const detail =
    err instanceof Error
      ? err.message
      : typeof err === "string"
        ? err
        : "unknown error";
  return new Error(`[vibes/indexeddb] ${context}: ${detail}`);
}

function promisifyRequest<T>(
  request: IDBRequest<T>,
  context: string,
): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => {
      reject(wrapError(context, request.error));
    };
  });
}

function promisifyTransaction(
  tx: IDBTransaction,
  context: string,
): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => {
      reject(wrapError(context, tx.error));
    };
    tx.onabort = () => {
      reject(wrapError(context, tx.error ?? new Error("transaction aborted")));
    };
  });
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(wrapError("open", new Error("IndexedDB is not available")));
      return;
    }

    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;

      if (!db.objectStoreNames.contains(STORE_CONVERSATIONS)) {
        db.createObjectStore(STORE_CONVERSATIONS, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(STORE_CLAIMSETS)) {
        db.createObjectStore(STORE_CLAIMSETS, { keyPath: "answerId" });
      }
      if (!db.objectStoreNames.contains(STORE_FILEINDEX)) {
        db.createObjectStore(STORE_FILEINDEX, { keyPath: "fileId" });
      }
      if (!db.objectStoreNames.contains(STORE_TOMBSTONES)) {
        db.createObjectStore(STORE_TOMBSTONES, { keyPath: "fileId" });
      }
      if (!db.objectStoreNames.contains(STORE_SETTINGS)) {
        db.createObjectStore(STORE_SETTINGS, { keyPath: "key" });
      }
      if (!db.objectStoreNames.contains(STORE_LEDGER)) {
        const ledgerStore = db.createObjectStore(STORE_LEDGER, {
          keyPath: "id",
          autoIncrement: true,
        });
        ledgerStore.createIndex("conversationId", "conversationId", {
          unique: false,
        });
      }
      if (!db.objectStoreNames.contains(STORE_BLOBS)) {
        db.createObjectStore(STORE_BLOBS, { keyPath: "fileId" });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(wrapError("open", request.error));
    request.onblocked = () => {
      reject(
        wrapError(
          "open",
          new Error("blocked by another open connection at an older version"),
        ),
      );
    };
  });
}

/** Interior blob record — kept separate from the raw Blob so the store has a
 * stable keyPath even though Blob itself carries no fileId. */
interface StoredBlob {
  fileId: string;
  blob: Blob;
}

export async function openStorage(): Promise<VibesStorage> {
  const db = await openDatabase();

  function tx(
    stores: string | string[],
    mode: IDBTransactionMode,
  ): IDBTransaction {
    try {
      return db.transaction(stores, mode);
    } catch (err) {
      throw wrapError(`begin transaction on ${String(stores)}`, err);
    }
  }

  return {
    // Conversations ---------------------------------------------------------
    async saveConversation(c: Conversation): Promise<void> {
      const t = tx(STORE_CONVERSATIONS, "readwrite");
      t.objectStore(STORE_CONVERSATIONS).put(c);
      await promisifyTransaction(t, `saveConversation(${c.id})`);
    },

    async getConversation(id: string): Promise<Conversation | null> {
      const t = tx(STORE_CONVERSATIONS, "readonly");
      const result = await promisifyRequest<Conversation | undefined>(
        t.objectStore(STORE_CONVERSATIONS).get(id),
        `getConversation(${id})`,
      );
      return result ?? null;
    },

    async listConversations(): Promise<Conversation[]> {
      const t = tx(STORE_CONVERSATIONS, "readonly");
      const all = await promisifyRequest<Conversation[]>(
        t.objectStore(STORE_CONVERSATIONS).getAll(),
        "listConversations",
      );
      return all.sort((a, b) => b.updatedAt - a.updatedAt);
    },

    async deleteConversation(id: string): Promise<void> {
      const t = tx(STORE_CONVERSATIONS, "readwrite");
      t.objectStore(STORE_CONVERSATIONS).delete(id);
      await promisifyTransaction(t, `deleteConversation(${id})`);
    },

    // Claims ------------------------------------------------------------------
    async saveClaimSet(conversationId: string, set: ClaimSet): Promise<void> {
      const record: StoredClaimSet = { ...set, conversationId };
      const t = tx(STORE_CLAIMSETS, "readwrite");
      t.objectStore(STORE_CLAIMSETS).put(record);
      await promisifyTransaction(
        t,
        `saveClaimSet(${conversationId}, ${set.answerId})`,
      );
    },

    async getClaimSet(answerId: string): Promise<ClaimSet | null> {
      const t = tx(STORE_CLAIMSETS, "readonly");
      const result = await promisifyRequest<StoredClaimSet | undefined>(
        t.objectStore(STORE_CLAIMSETS).get(answerId),
        `getClaimSet(${answerId})`,
      );
      if (!result) return null;
      const { conversationId: _conversationId, ...claimSet } = result;
      return claimSet;
    },

    // File index --------------------------------------------------------------
    async addFileRef(entry: FileIndexEntry): Promise<void> {
      const t = tx(STORE_FILEINDEX, "readwrite");
      t.objectStore(STORE_FILEINDEX).put(entry);
      await promisifyTransaction(t, `addFileRef(${entry.fileId})`);
    },

    async getFileIndex(): Promise<FileIndexEntry[]> {
      const t = tx(STORE_FILEINDEX, "readonly");
      return promisifyRequest<FileIndexEntry[]>(
        t.objectStore(STORE_FILEINDEX).getAll(),
        "getFileIndex",
      );
    },

    async releaseFileRef(
      fileId: string,
      conversationId: string,
    ): Promise<FileIndexEntry | null> {
      const t = tx(STORE_FILEINDEX, "readwrite");
      const store = t.objectStore(STORE_FILEINDEX);
      const entry = await promisifyRequest<FileIndexEntry | undefined>(
        store.get(fileId),
        `releaseFileRef.get(${fileId})`,
      );
      if (!entry) {
        // Nothing to release; let the (no-op) transaction finish cleanly.
        await promisifyTransaction(t, `releaseFileRef(${fileId})`);
        return null;
      }
      const updated: FileIndexEntry = {
        ...entry,
        conversationIds: entry.conversationIds.filter(
          (id) => id !== conversationId,
        ),
      };
      if (updated.conversationIds.length > 0) {
        store.put(updated);
      }
      await promisifyTransaction(t, `releaseFileRef(${fileId})`);
      return updated;
    },

    async removeFileEntry(fileId: string): Promise<void> {
      const t = tx(STORE_FILEINDEX, "readwrite");
      t.objectStore(STORE_FILEINDEX).delete(fileId);
      await promisifyTransaction(t, `removeFileEntry(${fileId})`);
    },

    // Tombstones ----------------------------------------------------------------
    async addTombstone(tomb: Tombstone): Promise<void> {
      const t = tx(STORE_TOMBSTONES, "readwrite");
      t.objectStore(STORE_TOMBSTONES).put(tomb);
      await promisifyTransaction(t, `addTombstone(${tomb.fileId})`);
    },

    async listTombstones(): Promise<Tombstone[]> {
      const t = tx(STORE_TOMBSTONES, "readonly");
      return promisifyRequest<Tombstone[]>(
        t.objectStore(STORE_TOMBSTONES).getAll(),
        "listTombstones",
      );
    },

    async removeTombstone(fileId: string): Promise<void> {
      const t = tx(STORE_TOMBSTONES, "readwrite");
      t.objectStore(STORE_TOMBSTONES).delete(fileId);
      await promisifyTransaction(t, `removeTombstone(${fileId})`);
    },

    // Settings & ledger -----------------------------------------------------------
    async saveSettings(s: Settings): Promise<void> {
      const record: StoredSettings = { ...s, key: SETTINGS_KEY };
      const t = tx(STORE_SETTINGS, "readwrite");
      t.objectStore(STORE_SETTINGS).put(record);
      await promisifyTransaction(t, "saveSettings");
    },

    async getSettings(): Promise<Settings | null> {
      const t = tx(STORE_SETTINGS, "readonly");
      const result = await promisifyRequest<StoredSettings | undefined>(
        t.objectStore(STORE_SETTINGS).get(SETTINGS_KEY),
        "getSettings",
      );
      if (!result) return null;
      const { key: _key, ...settings } = result;
      return settings;
    },

    async appendLedger(
      conversationId: string,
      entry: LedgerEntry,
    ): Promise<void> {
      const record: StoredLedgerEntry = { ...entry, conversationId };
      const t = tx(STORE_LEDGER, "readwrite");
      t.objectStore(STORE_LEDGER).add(record);
      await promisifyTransaction(t, `appendLedger(${conversationId})`);
    },

    async getLedger(conversationId: string): Promise<LedgerEntry[]> {
      const t = tx(STORE_LEDGER, "readonly");
      const index = t.objectStore(STORE_LEDGER).index("conversationId");
      const rows = await promisifyRequest<StoredLedgerEntry[]>(
        index.getAll(conversationId),
        `getLedger(${conversationId})`,
      );
      return rows.map(({ id: _id, conversationId: _cid, ...entry }) => entry);
    },

    // Document blobs -----------------------------------------------------------
    async saveBlob(fileId: string, blob: Blob): Promise<void> {
      const record: StoredBlob = { fileId, blob };
      const t = tx(STORE_BLOBS, "readwrite");
      t.objectStore(STORE_BLOBS).put(record);
      await promisifyTransaction(t, `saveBlob(${fileId})`);
    },

    async getBlob(fileId: string): Promise<Blob | null> {
      const t = tx(STORE_BLOBS, "readonly");
      const result = await promisifyRequest<StoredBlob | undefined>(
        t.objectStore(STORE_BLOBS).get(fileId),
        `getBlob(${fileId})`,
      );
      return result?.blob ?? null;
    },

    async deleteBlob(fileId: string): Promise<void> {
      const t = tx(STORE_BLOBS, "readwrite");
      t.objectStore(STORE_BLOBS).delete(fileId);
      await promisifyTransaction(t, `deleteBlob(${fileId})`);
    },
  };
}

/**
 * In-memory implementation of VibesStorage — used in fixture/demo mode and
 * as a fallback when IndexedDB is unavailable (e.g. private browsing).
 *
 * Same semantics as src/storage/indexeddb.ts, backed by plain Maps instead
 * of an on-disk database. Nothing here persists across a page reload.
 */

import type {
  ClaimSet,
  Conversation,
  LedgerEntry,
  Settings,
} from "../lib/types";
import type { FileIndexEntry, Tombstone, VibesStorage } from "./types";

interface StoredLedgerEntry extends LedgerEntry {
  id: number;
  conversationId: string;
}

/** Deep-clone via structuredClone so callers can't mutate stored state
 * through a returned reference (matching IndexedDB's copy-on-read/write
 * semantics). */
function clone<T>(value: T): T {
  return structuredClone(value);
}

export function memoryStorage(): VibesStorage {
  const conversations = new Map<string, Conversation>();
  const claimSets = new Map<string, ClaimSet>();
  const fileIndex = new Map<string, FileIndexEntry>();
  const tombstones = new Map<string, Tombstone>();
  const blobs = new Map<string, Blob>();
  let settings: Settings | null = null;
  const ledger: StoredLedgerEntry[] = [];
  let nextLedgerId = 1;

  return {
    // Conversations ---------------------------------------------------------
    async saveConversation(c: Conversation): Promise<void> {
      conversations.set(c.id, clone(c));
    },

    async getConversation(id: string): Promise<Conversation | null> {
      const c = conversations.get(id);
      return c ? clone(c) : null;
    },

    async listConversations(): Promise<Conversation[]> {
      return Array.from(conversations.values())
        .map(clone)
        .sort((a, b) => b.updatedAt - a.updatedAt);
    },

    async deleteConversation(id: string): Promise<void> {
      conversations.delete(id);
    },

    // Claims ------------------------------------------------------------------
    async saveClaimSet(_conversationId: string, set: ClaimSet): Promise<void> {
      claimSets.set(set.answerId, clone(set));
    },

    async getClaimSet(answerId: string): Promise<ClaimSet | null> {
      const set = claimSets.get(answerId);
      return set ? clone(set) : null;
    },

    // File index --------------------------------------------------------------
    async addFileRef(entry: FileIndexEntry): Promise<void> {
      fileIndex.set(entry.fileId, clone(entry));
    },

    async getFileIndex(): Promise<FileIndexEntry[]> {
      return Array.from(fileIndex.values()).map(clone);
    },

    async releaseFileRef(
      fileId: string,
      conversationId: string,
    ): Promise<FileIndexEntry | null> {
      const entry = fileIndex.get(fileId);
      if (!entry) return null;
      const updated: FileIndexEntry = {
        ...entry,
        conversationIds: entry.conversationIds.filter(
          (id) => id !== conversationId,
        ),
      };
      if (updated.conversationIds.length > 0) {
        fileIndex.set(fileId, updated);
      }
      return clone(updated);
    },

    async removeFileEntry(fileId: string): Promise<void> {
      fileIndex.delete(fileId);
    },

    // Tombstones ----------------------------------------------------------------
    async addTombstone(t: Tombstone): Promise<void> {
      tombstones.set(t.fileId, clone(t));
    },

    async listTombstones(): Promise<Tombstone[]> {
      return Array.from(tombstones.values()).map(clone);
    },

    async removeTombstone(fileId: string): Promise<void> {
      tombstones.delete(fileId);
    },

    // Settings & ledger -----------------------------------------------------------
    async saveSettings(s: Settings): Promise<void> {
      settings = clone(s);
    },

    async getSettings(): Promise<Settings | null> {
      return settings ? clone(settings) : null;
    },

    async appendLedger(
      conversationId: string,
      entry: LedgerEntry,
    ): Promise<void> {
      ledger.push({ ...clone(entry), id: nextLedgerId++, conversationId });
    },

    async getLedger(conversationId: string): Promise<LedgerEntry[]> {
      return ledger
        .filter((e) => e.conversationId === conversationId)
        .map(({ id: _id, conversationId: _cid, ...entry }) => clone(entry));
    },

    // Document blobs -----------------------------------------------------------
    async saveBlob(fileId: string, blob: Blob): Promise<void> {
      blobs.set(fileId, blob);
    },

    async getBlob(fileId: string): Promise<Blob | null> {
      return blobs.get(fileId) ?? null;
    },

    async deleteBlob(fileId: string): Promise<void> {
      blobs.delete(fileId);
    },
  };
}

/**
 * The local data layer (plan.md §2.5, step 1): conversations, messages,
 * a ref-counted file index, persisted claim rows, settings, the cost ledger,
 * and a tombstone list of file deletions to retry.
 *
 * R1 web build: IndexedDB (src/storage/indexeddb.ts). Desktop later swaps in
 * SQLite via Tauri behind this same interface.
 */

import type {
  ClaimSet,
  Conversation,
  LedgerEntry,
  Settings,
} from "../lib/types";

export interface FileIndexEntry {
  fileId: string;
  filename: string;
  /** Conversations referencing this file — ref count for deletion (§3.7). */
  conversationIds: string[];
  /** True when this client performed the upload (safe to auto-delete). */
  uploadedByThisClient: boolean;
}

/** A failed files.delete queued for retry on next launch (§3.7). */
export interface Tombstone {
  fileId: string;
  queuedAt: number;
}

export interface VibesStorage {
  // Conversations ----------------------------------------------------------
  saveConversation(c: Conversation): Promise<void>;
  getConversation(id: string): Promise<Conversation | null>;
  listConversations(): Promise<Conversation[]>;
  deleteConversation(id: string): Promise<void>;

  // Claims (persisted rows with stable hashes — the §4.5 seam for R3) ------
  saveClaimSet(conversationId: string, set: ClaimSet): Promise<void>;
  getClaimSet(answerId: string): Promise<ClaimSet | null>;

  // File index -------------------------------------------------------------
  addFileRef(entry: FileIndexEntry): Promise<void>;
  getFileIndex(): Promise<FileIndexEntry[]>;
  /** Remove a conversation from a file's ref list; returns the updated entry
   * (or null if the entry no longer exists). */
  releaseFileRef(
    fileId: string,
    conversationId: string,
  ): Promise<FileIndexEntry | null>;
  removeFileEntry(fileId: string): Promise<void>;

  // Tombstones -------------------------------------------------------------
  addTombstone(t: Tombstone): Promise<void>;
  listTombstones(): Promise<Tombstone[]>;
  removeTombstone(fileId: string): Promise<void>;

  // Settings & ledger ------------------------------------------------------
  saveSettings(s: Settings): Promise<void>;
  getSettings(): Promise<Settings | null>;
  appendLedger(conversationId: string, entry: LedgerEntry): Promise<void>;
  getLedger(conversationId: string): Promise<LedgerEntry[]>;

  // Document blobs (kept locally so cited pages can render — §3.4) ---------
  saveBlob(fileId: string, blob: Blob): Promise<void>;
  getBlob(fileId: string): Promise<Blob | null>;
  deleteBlob(fileId: string): Promise<void>;
}

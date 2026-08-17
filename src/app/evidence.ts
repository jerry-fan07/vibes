/** Evidence-rail derivations and upload validation (plan.md §3.1, §3.4). */

import {
  FILE_LIMITS,
  type AttachedDocument,
  type Citation,
  type ClaimSet,
  type EvidenceSource,
  type Message,
} from "../lib/types";

export function validateUpload(file: File): string | null {
  const type = file.type || guessType(file.name);
  if (!FILE_LIMITS.acceptedTypes.includes(type as never)) {
    return `"${file.name}" isn't a supported type — PDF, images, or plain text (.txt, .md, .csv).`;
  }
  if (file.size > FILE_LIMITS.maxFileBytes) {
    return `"${file.name}" is ${(file.size / 1e6).toFixed(0)} MB — the limit is 500 MB.`;
  }
  return null;
}

function guessType(name: string): string {
  const ext = name.toLowerCase().split(".").pop() ?? "";
  const map: Record<string, string> = {
    pdf: "application/pdf",
    txt: "text/plain",
    md: "text/markdown",
    csv: "text/csv",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    png: "image/png",
    gif: "image/gif",
    webp: "image/webp",
  };
  return map[ext] ?? "";
}

/** Sources for the rail: uploaded files and searched pages, each with a live
 * claim count. Files with no claims resting on them show as unused — which
 * is itself useful information (§3.4). */
export function computeSources(
  documents: AttachedDocument[],
  messages: Message[],
  claimSets: ClaimSet[],
): EvidenceSource[] {
  const sources = new Map<string, EvidenceSource>();

  for (const d of documents) {
    sources.set(d.title, {
      key: d.title,
      kind: "file",
      title: d.title,
      claimCount: 0,
    });
  }

  // web pages that were cited anywhere join the same list
  const addWeb = (c: Citation) => {
    if (c.kind !== "web" || !c.url) return;
    if (!sources.has(c.url)) {
      sources.set(c.url, {
        key: c.url,
        kind: "web",
        title: c.title,
        url: c.url,
        claimCount: 0,
      });
    }
  };
  for (const m of messages) {
    if (m.role !== "assistant") continue;
    for (const b of m.blocks) for (const c of b.citations) addWeb(c);
  }

  for (const set of claimSets) {
    for (const claim of set.claims) {
      const credited = new Set<string>();
      for (const c of claim.citationBacking) {
        const key = c.kind === "web" ? c.url : c.documentTitle;
        credited.add(key);
      }
      // claims can also name sources the join didn't cover (e.g. unanchored)
      for (const label of claim.sources) {
        for (const key of sources.keys()) {
          if (label.includes(key) || key.includes(label)) credited.add(key);
        }
      }
      for (const key of credited) {
        const s = sources.get(key);
        if (s) s.claimCount++;
      }
    }
  }

  return [...sources.values()];
}

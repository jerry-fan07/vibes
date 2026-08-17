/**
 * The reading column.
 *
 * No bubbles and no avatars: the user's turn is set small and italic, like a
 * question pencilled in a margin, and the answer is the page. Finished turns
 * get `content-visibility: auto` so a long conversation still scrolls at
 * frame rate — the intrinsic-size hint keeps the scrollbar honest.
 */

import type { ReactNode } from "react";
import type { AssistantMessage, Message } from "../lib/types";

interface TranscriptProps {
  messages: Message[];
  children?: ReactNode;
  renderAnswer(m: AssistantMessage): ReactNode;
}

export function Transcript({ messages, children, renderAnswer }: TranscriptProps) {
  return (
    <div className="transcript">
      <div className="transcript-column">
        {messages.map((m) => (
          <div className="turn" key={m.id}>
            {m.role === "user" ? (
              <p className="user-turn">{m.text}</p>
            ) : (
              renderAnswer(m)
            )}
          </div>
        ))}
        {children}
      </div>
    </div>
  );
}

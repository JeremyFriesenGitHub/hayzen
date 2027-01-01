import type { ChatThread } from "@hayzen/contracts";
import { HayzenRpcError } from "@hayzen/contracts/protocol";
import { useEffect, useState } from "react";
import type { LiveRpcClient } from "~/rpc/client";

export interface PhoneChats {
  /** Undefined until the computer has sent them. */
  readonly threads?: ReadonlyArray<ChatThread> | undefined;
  /** The computer keeps its chats to itself: the student has not switched sharing on. */
  readonly refused: boolean;
  readonly online: boolean;
}

/** The computer's chats on a phone, current while connected. Nothing is saved on the phone. */
export function useChats(transport: LiveRpcClient, online: boolean): PhoneChats {
  const [chats, setChats] = useState<Omit<PhoneChats, "online">>({ refused: false });
  useEffect(() => {
    if (!online) return;
    let latest = 0;
    const load = async () => {
      const request = ++latest;
      try {
        const threads = await transport.call("chat.threads.list");
        if (request === latest) setChats({ threads, refused: false });
      } catch (err) {
        if (request === latest && err instanceof HayzenRpcError && err.code === "Unauthorized")
          setChats({ refused: true });
      }
    };
    void load();
    const off = transport.subscribe("chat.threads.subscribe", {}, () => void load());
    return () => {
      latest++;
      off();
    };
  }, [transport, online]);
  return { ...chats, online };
}

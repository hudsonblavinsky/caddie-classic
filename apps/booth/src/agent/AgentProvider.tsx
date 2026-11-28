import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { AgentClient, type AgentHealth } from "./agentClient.ts";

const AgentContext = createContext<AgentClient | null>(null);

export function AgentProvider({ children }: { children: ReactNode }) {
  const [client] = useState(() => new AgentClient());
  useEffect(() => {
    client.start();
    return () => client.stop();
  }, [client]);
  return <AgentContext.Provider value={client}>{children}</AgentContext.Provider>;
}

export function useAgent(): AgentClient {
  const c = useContext(AgentContext);
  if (!c) throw new Error("useAgent must be used inside <AgentProvider>");
  return c;
}

/** Health snapshot, refreshed ~4×/s. */
export function useAgentHealth(): AgentHealth | null {
  const client = useAgent();
  const [health, setHealth] = useState<AgentHealth | null>(null);
  useEffect(() => client.onHealth(setHealth), [client]);
  return health;
}

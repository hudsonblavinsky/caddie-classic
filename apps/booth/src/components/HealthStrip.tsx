import { useAgentHealth } from "../agent/AgentProvider.tsx";

function level(ok: boolean, warn: boolean): "ok" | "warn" | "bad" {
  return ok ? "ok" : warn ? "warn" : "bad";
}

/** Camera health readout: connection, FPS, latency, inference time, last detection, confidence. */
export function HealthStrip() {
  const h = useAgentHealth();
  if (!h) return null;
  const connected = h.connection === "open";
  const age = h.lastDetectionAgeS;
  const items = [
    { label: "Agent", value: connected ? "Connected" : h.connection === "connecting" ? "Connecting…" : "Offline", lvl: level(connected, h.connection === "connecting") },
    { label: "Camera", value: h.agentStatus?.cameraOk ? "OK" : "No frames", lvl: level(!!h.agentStatus?.cameraOk, false) },
    { label: "FPS", value: h.fps.toFixed(0), lvl: level(h.fps >= 25, h.fps >= 12) },
    { label: "Latency", value: `${h.latencyMs.toFixed(0)} ms`, lvl: level(h.latencyMs < 80, h.latencyMs < 200) },
    { label: "Model", value: `${h.inferMs.toFixed(0)} ms`, lvl: level(h.inferMs < 40, h.inferMs < 100) },
    { label: "Last ball", value: age === null ? "—" : age < 1 ? "now" : `${age.toFixed(0)} s ago`, lvl: level(age !== null && age < 5, age !== null && age < 30) },
    { label: "Confidence", value: h.meanConfidence === null ? "—" : `${Math.round(h.meanConfidence * 100)}%`, lvl: level((h.meanConfidence ?? 0) > 0.6, (h.meanConfidence ?? 0) > 0.35) },
  ] as const;
  return (
    <div className="health-strip" role="status" aria-live="polite">
      {items.map((it) => (
        <div key={it.label} className={`health-item ${it.lvl}`}>
          <span className="dot" aria-hidden />
          <span className="label">{it.label}</span>
          <span className="value">{it.value}</span>
        </div>
      ))}
      {h.error && <div className="health-error">{h.error}</div>}
    </div>
  );
}

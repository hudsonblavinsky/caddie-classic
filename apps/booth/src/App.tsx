import { AgentProvider } from "./agent/AgentProvider.tsx";
import { HealthStrip } from "./components/HealthStrip.tsx";
import { LiveView } from "./components/LiveView.tsx";

/**
 * Phase 1 shell: live camera + ball outlines + health strip.
 * Later phases add screens (attract, sign-up, game, results, leaderboards, staff)
 * as siblings under the same providers.
 */
export function App() {
  return (
    <AgentProvider>
      <main className="screen">
        <header className="topbar">
          <h1 className="title">
            The Caddie Classic <span className="tag">Live feed</span>
          </h1>
        </header>
        <LiveView />
        <footer className="footer">
          <HealthStrip />
          <span className="powered">Powered by Roboflow · RF-DETR + ByteTrack</span>
        </footer>
      </main>
    </AgentProvider>
  );
}

import { useEffect, useRef } from "react";
import { useAgent, useAgentHealth } from "../agent/AgentProvider.tsx";
import type { LiveFrame } from "../agent/agentClient.ts";
import { drawLive, drawNoSignal } from "../render/drawLive.ts";

/** Full-bleed canvas showing the camera with ball outlines. Draws on requestAnimationFrame. */
export function LiveView({ showConfidence = true }: { showConfidence?: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const frameRef = useRef<LiveFrame | null>(null);
  const dirtyRef = useRef(true);
  const agent = useAgent();
  const health = useAgentHealth();
  const connectedRef = useRef(false);
  connectedRef.current = health?.connection === "open";

  useEffect(() => {
    agent.setFrameSink((f) => {
      frameRef.current = f;
      dirtyRef.current = true;
    });
    return () => agent.setFrameSink(null);
  }, [agent]);

  useEffect(() => {
    const canvas = canvasRef.current!;
    const ctx = canvas.getContext("2d")!;
    let raf = 0;

    const resize = () => {
      const dpr = window.devicePixelRatio || 1;
      const { clientWidth, clientHeight } = canvas;
      canvas.width = Math.round(clientWidth * dpr);
      canvas.height = Math.round(clientHeight * dpr);
      dirtyRef.current = true;
    };
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);
    resize();

    const loop = () => {
      raf = requestAnimationFrame(loop);
      if (!dirtyRef.current) return;
      dirtyRef.current = false;
      const f = frameRef.current;
      if (f && connectedRef.current) drawLive(ctx, f, { showConfidence });
      else drawNoSignal(ctx, "Waiting for the booth camera…");
    };
    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [showConfidence]);

  // Repaint the "no signal" card when the connection drops.
  useEffect(() => {
    dirtyRef.current = true;
  }, [health?.connection]);

  return <canvas ref={canvasRef} className="live-canvas" />;
}

"use client";

import { useEffect, useRef } from "react";

export default function ShaderStudio() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    let disposed = false;
    let cleanup: (() => void) | undefined;

    (async () => {
      const [{ default: GUI }, { createStudio }] = await Promise.all([
        import("lil-gui"),
        import("@/lib/studio"),
      ]);
      if (disposed || !canvasRef.current) return;
      cleanup = createStudio(canvasRef.current, GUI);
    })();

    return () => {
      disposed = true;
      cleanup?.();
    };
  }, []);

  return <canvas ref={canvasRef} className="stage" />;
}

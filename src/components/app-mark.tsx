"use client";
import { useEffect, useRef } from "react";

export function AppMark({ pixels, size = 32 }: { pixels: string; size?: number }) {
  const target = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const ctx = target.current?.getContext("2d");
    if (!ctx || pixels.length !== 5464) return;
    const rgba = Uint8ClampedArray.from(atob(pixels), (c) => c.charCodeAt(0));
    if (rgba.length === 4096) ctx.putImageData(new ImageData(rgba, 32, 32), 0, 0);
  }, [pixels]);
  return (
    <canvas
      width={32}
      height={32}
      style={{ width: size, height: size, flexShrink: 0 }}
      ref={target}
    />
  );
}

// Decode the local image in image mode. Only fixed-size RGBA pixels leave the browser.
export async function readMark(file: File) {
  if (!["image/png", "image/svg+xml", "image/webp"].includes(file.type) || file.size > 512 * 1024)
    throw Error();
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const width = img.naturalWidth,
      height = img.naturalHeight;
    if (!width || !height || Math.max(width, height) > 4096) throw Error();
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 32;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw Error();
    const k = 32 / Math.max(width, height);
    ctx.drawImage(img, (32 - k * width) / 2, (32 - k * height) / 2, k * width, k * height);
    return btoa(String.fromCharCode(...ctx.getImageData(0, 0, 32, 32).data));
  } finally {
    URL.revokeObjectURL(url);
  }
}

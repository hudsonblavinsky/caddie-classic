// Small JSON POST helper for the lab's API routes.
export async function postJson(path, body, passcode) {
  const res = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-lab-passcode": passcode },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

/** Grab the current video picture as base64 JPEG (no data: prefix), at most `maxWidth` wide. */
export function grabVideo(video, maxWidth = 640, quality = 0.8) {
  const scale = Math.min(1, maxWidth / video.videoWidth);
  const c = document.createElement("canvas");
  c.width = Math.round(video.videoWidth * scale);
  c.height = Math.round(video.videoHeight * scale);
  c.getContext("2d").drawImage(video, 0, 0, c.width, c.height);
  const url = c.toDataURL("image/jpeg", quality);
  return { image: url.slice(url.indexOf(",") + 1), scale };
}

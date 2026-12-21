import type { Track } from "./contracts";

export function trackSeconds(tracks: Track[]): number | undefined {
  let total = 0;
  for (const track of tracks) {
    if (track.heading) continue;
    const match = /^(?:(\d+):)?(\d{1,2}):([0-5]\d)$/.exec(track.duration ?? "");
    if (match && (!match[1] || Number(match[2]) < 60)) {
      const length =
        Number(match[1] ?? 0) * 3600 + Number(match[2]) * 60 + Number(match[3]);
      if (!length) return;
      total += length;
    } else if (track.parts) {
      const subtotal = trackSeconds(track.parts);
      if (!subtotal) return;
      total += subtotal;
    } else return;
  }
  return total || undefined;
}

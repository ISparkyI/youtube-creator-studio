// Hidden window used by the production pipeline: draws the default thumbnail and saves it.
import { useEffect } from "react";
import { api } from "./api";
import { defaultThumb, drawThumb, ensureFont, loadImage, type Frame, type FrameRef } from "./thumb";

export default function AutoThumb({ recordingId }: { recordingId: string }) {
  useEffect(() => {
    (async () => {
      const rec = (await api.listRecordings()).find((r) => r.id === recordingId);
      if (!rec) throw new Error("запис не знайдено");
      const d = defaultThumb(rec);
      if (!d.right) throw new Error("у записі немає кадрів");
      await ensureFont();
      const load = async (f: FrameRef | null): Promise<Frame | null> => {
        if (!f) return null;
        const url = await api.readImage(f.path);
        return url ? { img: await loadImage(url), crop: f.chapter.crop } : null;
      };
      const [l, r] = await Promise.all([load(d.left), load(d.right)]);
      const canvas = document.createElement("canvas");
      drawThumb(canvas, l, r, d.options);
      const res = await api.saveThumbnail(rec.id, canvas.toDataURL("image/jpeg", 0.94));
      if (!res.ok) throw new Error(res.error || "не збереглось");
      api.autoThumbDone(recordingId, true, "");
    })().catch((e) => api.autoThumbDone(recordingId, false, String(e?.message || e)));
  }, []);
  return null;
}

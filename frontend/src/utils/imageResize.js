/**
 * Downscales an image File in-browser so high-res camera uploads (e.g. 12MP)
 * stay crisp for ANPR (<=1280px longest edge) without slow multi-megabyte uploads.
 */
export function downscaleImageFile(file, maxDim = 1280) {
  return new Promise((resolve) => {
    if (!file || !file.type?.startsWith("image/")) return resolve(file);
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      const w = img.naturalWidth || img.width;
      const h = img.naturalHeight || img.height;
      if (!w || !h || Math.max(w, h) <= maxDim) return resolve(file);
      const scale = maxDim / Math.max(w, h);
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(w * scale));
      canvas.height = Math.max(1, Math.round(h * scale));
      canvas.getContext("2d")?.drawImage(img, 0, 0, canvas.width, canvas.height);
      canvas.toBlob(
        (blob) =>
          resolve(
            blob
              ? new File([blob], (file.name || "plate.jpg").replace(/\.[^.]+$/, ".jpg"), {
                  type: "image/jpeg",
                })
              : file
          ),
        "image/jpeg",
        0.9
      );
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(file);
    };
    img.src = url;
  });
}

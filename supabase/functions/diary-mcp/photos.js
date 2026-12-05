// 日記の写真を、Supabase の非公開の置き場（ストレージ）から取り出す。
// 置き場の中の並び: <年度>/photos/<名前>.jpg（短辺 1080 ピクセルの JPEG。1 種類だけ）
const BUCKET = "diary-photos";

function toBase64(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

const encodePath = (path) => path.split("/").map(encodeURIComponent).join("/");

export function createPhotoStore({ supabaseUrl, serviceKey, fetchImpl = fetch }) {
  const base = `${supabaseUrl}/storage/v1`;
  const headers = { Authorization: `Bearer ${serviceKey}`, apikey: serviceKey };
  return {
    // 写真の中身を base64 で返す
    async download(path) {
      const res = await fetchImpl(`${base}/object/${BUCKET}/${encodePath(path)}`, { headers });
      if (!res.ok) {
        throw new Error(`photo download failed: ${res.status}`);
      }
      return toBase64(new Uint8Array(await res.arrayBuffer()));
    },
    // 期限つきのリンクを返す。リンクを知っていれば、期限までは誰でもその 1 枚を開ける
    async signUrl(path, seconds) {
      const res = await fetchImpl(`${base}/object/sign/${BUCKET}/${encodePath(path)}`, {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ expiresIn: seconds }),
      });
      if (!res.ok) {
        throw new Error(`photo sign failed: ${res.status}`);
      }
      const body = await res.json();
      return base + (body.signedURL ?? body.signedUrl);
    },
  };
}
